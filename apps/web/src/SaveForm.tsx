import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBeforeUnload } from 'react-router'
import { Button } from './components/ui/button'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible'
import { PilotError } from './movement-api'

export type Saved = (id: string, message: string) => void

export function CurrentTime() {
  return <Button type="button" variant="outline" size="sm" onClick={event => {
    const form = event.currentTarget.form!
    const time = form.elements.namedItem('local') as HTMLInputElement
    const offset = form.elements.namedItem('offset') as HTMLInputElement
    time.valueAsNumber = Math.floor(Date.now() / 1000) * 1000
    offset.value = '+00:00'
    time.dispatchEvent(new Event('input', { bubbles: true }))
  }}>Use current UTC time</Button>
}

export function EntryForm({ label, children }: { label: string; children: ReactNode }) {
  return <Collapsible className="entry">
    <CollapsibleTrigger asChild>
      <Button variant="ghost" className="group w-full justify-between text-primary">
        {label}<ChevronDown className="group-data-[state=open]:rotate-180"/>
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent forceMount className="data-[state=closed]:hidden">{children}</CollapsibleContent>
  </Collapsible>
}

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
  useBeforeUnload(event => {
    if (!pending.current && !dirty) return
    event.preventDefault()
    event.returnValue = true
  })
  useEffect(() => () => pending.current?.abort(), [])

  return <form data-dirty={dirty} data-saving={busy} onChange={() => setDirty(true)} onSubmit={async event => {
    event.preventDefault()
    if (pending.current || blocked) return
    const forms = Array.from(document.querySelectorAll('.entries form'))
    if (forms.some(form => form !== event.currentTarget && form.matches('[data-saving=true]'))) {
      setError('Wait for the other report to finish saving.')
      return
    }
    if (forms.some(form => form !== event.currentTarget && form.matches('[data-dirty=true]')) &&
      !window.confirm('Saving will discard the changes in your other form. Continue?')) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const id = await submit(new FormData(event.currentTarget), controller.signal)
      if (!controller.signal.aborted) {
        pending.current = null
        setDirty(false)
        onSaved(id, title + (id ? ' saved for trip #' + id + '.' : ' saved.'))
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
    {blocked ? <Button type="button" onClick={reload}>Reload and review</Button>
      : <Button disabled={busy}>{busy ? 'Saving…' : 'Save ' + title.toLowerCase()}</Button>}
  </form>
}
