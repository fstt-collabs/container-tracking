import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBeforeUnload, useBlocker } from 'react-router'
import { PilotError } from './movement-api'

export type Saved = (id: string, message: string) => void

export function SaveForm({ title, children, submit, onSaved, reload }: {
  title: string
  children: ReactNode
  submit: (fields: FormData, signal: AbortSignal) => Promise<string>
  onSaved: Saved
  reload: () => void
}) {
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const navigation = useBlocker(() => pending.current !== null)
  useEffect(() => {
    if (navigation.state === 'blocked') navigation.reset()
  }, [navigation])
  useBeforeUnload(event => {
    if (!pending.current) return
    event.preventDefault()
    event.returnValue = true
  })
  useEffect(() => () => pending.current?.abort(), [])

  return <form data-dirty={dirty} data-saving={busy} onChange={() => setDirty(true)} onSubmit={async event => {
    event.preventDefault()
    if (pending.current || blocked) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const id = await submit(new FormData(event.currentTarget), controller.signal)
      if (!controller.signal.aborted) {
        pending.current = null
        onSaved(id, title + ' saved for trip #' + id + '.')
      }
    } catch (failure) {
      if (controller.signal.aborted) return
      if (failure instanceof PilotError && ['conflict', 'duplicate_gate', 'stale_report', 'network', 'uncertain'].includes(failure.code)) {
        setBlocked(true)
      }
      setError((failure as Error).message)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
    }}>
    <fieldset disabled={busy || blocked}>{children}</fieldset>
    {error && <p role="alert">{error}</p>}
    {blocked ? <button type="button" onClick={reload}>Reload and review</button>
      : <button disabled={busy}>{busy ? 'Saving…' : 'Save ' + title.toLowerCase()}</button>}
  </form>
}
