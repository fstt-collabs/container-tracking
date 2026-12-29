import type { Trip } from './checkpoints'
import { CurrentTime, EntryForm, SaveForm, type Saved } from './SaveForm'
import { fileGate } from './movement-writes'
import type { Access } from './movement-api'
import { displayTime, type Gate } from './movement-data'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'

export function GateForm({ access, trip, kind, onSaved, reload }: {
  access: Access; trip: Trip; kind: Gate; onSaved: Saved; reload: () => void
}) {
  const incoming = kind === 'gate_in'
  const gate = incoming ? 'Gate-in' : 'Gate-out'
  const current = (incoming ? trip.arrival : trip.departure)[0]
  const title = current ? 'Correction' : gate
  return <EntryForm label={(current ? 'Correct ' : 'Report ') + gate.toLowerCase()}>
    <SaveForm title={title} onSaved={onSaved} reload={reload} submit={(fields, signal) => fileGate(access, {
      tripId: trip.plan.id, kind, local: String(fields.get('local')), offset: String(fields.get('offset')),
      evidence: String(fields.get('evidence')),
      details: String(fields.get('details')),
      correction: current ? { id: current.id, reason: String(fields.get('reason')) } : undefined,
    }, signal)}>
      <p>Trip #{trip.plan.id} · {(incoming ? trip.plan.destination : trip.plan.origin).name}</p>
      {current && <p>Correcting report #{current.id} · {displayTime(current.occurredAt)}</p>}
      <div className="time-fields">
        <label>Occurrence time<Input name="local" required type="datetime-local" step="1"
          defaultValue={current ? new Date(current.occurredAt).toISOString().slice(0, 19) : ''} /></label>
        <label>UTC offset<Input name="offset" required placeholder="+01:00" defaultValue="+00:00"/></label>
      </div>
      {!current && <CurrentTime/>}
      <label>Description (optional)<Textarea name="details" rows={3} defaultValue={current?.details ?? ''}
        placeholder="Describe the seal, container condition or any exceptions at the gate."/></label>
      <p className="hint">Visible on the local timeline. Shared gate reports omit this description.</p>
      <label>Evidence reference (optional)<Input name="evidence" defaultValue={current?.evidenceReference ?? ''}/></label>
      {current && <label>Correction reason<Textarea name="reason" required rows={2}/></label>}
    </SaveForm>
  </EntryForm>
}
