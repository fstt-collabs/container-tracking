import { useState } from 'react'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Textarea } from './components/ui/textarea'
import { CurrentTime, EntryForm, SaveForm, type Saved } from './SaveForm'
import { occurrence, planLeg } from './movement-writes'
import { pilotRequest, PilotError, type Access } from './movement-api'
import type { Facility } from './movement-data'
import { milestones, validOperation } from './journey'

type Props = { access: Access; equipmentId: string; reload: () => void; onSaved: Saved }
const field = (f: FormData, key: string) => String(f.get(key) ?? '').trim()

export function PlanForm({ access, equipmentId, facilities, ...controls }: Props & { facilities: Facility[] }) {
  const [mode, setMode] = useState('road')
  return <EntryForm label={`Plan a ${mode} trip`}>
    <SaveForm {...controls} title={mode + ' trip'} submit={(f, signal) =>
      planLeg(access, equipmentId, field(f, 'dispatch'), {
        originId: field(f, 'origin'), destinationId: field(f, 'destination'), mode,
         loadState: field(f, 'loadState') || undefined, tripReference: field(f, 'trip') || undefined,
         sharedLegId: field(f, 'sharedLeg') || undefined,
      }, signal)}>
      <div className="pair">
        <label>Mode<NativeSelect value={mode} onChange={e => setMode(e.target.value)}>
          <option value="road">Road</option><option value="rail">Rail</option><option value="sea">Sea</option>
        </NativeSelect></label>
        <label>Load<NativeSelect name="loadState"><option value="">Unknown</option>
          <option value="loaded">Loaded</option><option value="empty">Empty</option></NativeSelect></label>
        {['Origin', 'Destination'].map((label, i) => <label key={label}>{label}
          <NativeSelect name={label.toLowerCase()} required defaultValue={facilities[i]?.id}>
            {facilities.map(site => <option value={site.id} key={site.id}>{site.name}</option>)}
          </NativeSelect>
        </label>)}
      </div>
      <label>Trip reference (optional)<Input name="trip" placeholder="Shared across legs"/></label>
     <label>Dispatch reference (optional)<Input name="dispatch"/></label>
     {access.organization && <label>Shared leg ID (optional)<Input name="sharedLeg" placeholder="Leave blank for a new ID"/></label>}
    </SaveForm>
  </EntryForm>
}

export function MilestoneForm({ access, equipmentId, reference, ...controls }: Props & { reference?: string }) {
  const [damage, setDamage] = useState(false)
  return <EntryForm label="Record milestone">
    <SaveForm {...controls} title="Milestone" submit={async (f, signal) => {
      const result = await pilotRequest(access, `/containers/${equipmentId}/operations`, signal, {
        kind: field(f, 'kind'), occurredAt: occurrence(field(f, 'local'), field(f, 'offset')),
        details: field(f, 'details') || undefined, tripReference: field(f, 'trip') || undefined,
        evidenceReference: field(f, 'evidence') || undefined,
      })
      if (!validOperation(result) || result.kind !== field(f, 'kind')) throw new PilotError('uncertain', 'Reload to verify the saved milestone.')
      return ''
    }}>
      <label>Milestone<NativeSelect name="kind" onChange={e => setDamage(e.target.value === 'damage_reported')}>{Object.entries(milestones).map(([key, label]) =>
        <option key={key} value={key}>{label}</option>)}</NativeSelect></label>
      <div className="time-fields">
        <label>Milestone time<Input name="local" required type="datetime-local" step="1"/></label>
        <label>Time offset<Input name="offset" required defaultValue="+00:00"/></label>
      </div>
      <CurrentTime/>
      <label>Trip reference (optional)<Input name="trip" defaultValue={reference}/></label>
      <label>{damage ? 'Damage description (optional)' : 'Description (optional)'}
        <Textarea name="details" rows={3} placeholder={damage
          ? 'Which part is damaged? Describe the extent, seal condition and any precautions taken.'
          : 'What did you observe? Include any follow-up for the next shift.'}/></label>
      {access.organization && <p className="hint">This note appears on your organization’s timeline. It stays out of shared gate reports.</p>}
      <label>Milestone evidence (optional)<Input name="evidence"/></label>
    </SaveForm>
  </EntryForm>
}
