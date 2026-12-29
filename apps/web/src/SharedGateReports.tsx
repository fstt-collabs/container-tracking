import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { EntryForm, SaveForm, type Saved } from './SaveForm'
import { validSharedGate, type Gate } from './movement-data'
import { pilotRequest, type Access } from './movement-api'

export function SharedGateExport({ access, path, kind }: { access: Access; path: string; kind: Gate }) {
  const [envelope, setEnvelope] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [copied, setCopied] = useState(false)
  async function prepare() {
    setPending(true)
    setCopied(false)
    setError('')
    setEnvelope('')
    try {
      const result = await pilotRequest(access, path, AbortSignal.timeout(15_000))
      if (!validSharedGate(result)) throw new Error('Invalid report package.')
      setEnvelope(JSON.stringify(result))
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setPending(false)
    }
  }
  return <EntryForm label={kind === 'gate_out' ? 'Share gate-out' : 'Share gate-in'}>
    <div className="grid gap-3 p-3">
      <p className="hint">Send this signed package to the partner organization. Employee identities and private notes stay here.</p>
      <Button variant="outline" disabled={pending} onClick={prepare}>Prepare report package</Button>
      {error && <p role="alert">{error}</p>}
      {envelope && <>
        <label>Signed report package<Textarea className="max-h-32 font-mono text-xs" readOnly value={envelope} onFocus={e => e.currentTarget.select()}/></label>
        <Button onClick={async () => {
          try {
            await navigator.clipboard.writeText(envelope)
            setCopied(true)
            setError('')
          } catch {
            setCopied(false)
            setError('Select the signed package above and copy it manually.')
          }
        }}>{copied ? <><Check/>Package copied</> : <><Copy/>Copy package</>}</Button>
      </>}
    </div>
  </EntryForm>
}

export function SharedGateImport({ access, path, onSaved, reload }: {
  access: Access; path: string; onSaved: Saved; reload: () => void
}) {
  return <EntryForm label="Import partner report">
    <SaveForm onSaved={onSaved} reload={reload} title="Partner report" submit={async (fields, signal) => {
      let envelope: unknown
      try {
        envelope = JSON.parse(String(fields.get('envelope')))
      } catch {
        throw new Error('Paste the complete signed report package.')
      }
      if (!validSharedGate(envelope)) throw new Error('Paste the complete signed report package.')
      await pilotRequest(access, path, signal, envelope)
      return ''
    }}>
      <label>Signed report package<Textarea className="max-h-40 font-mono text-xs" placeholder="Paste the complete package from the sending organization" name="envelope" required maxLength={16 * 1024}/></label>
    </SaveForm>
  </EntryForm>
}
