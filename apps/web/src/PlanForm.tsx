import { SaveForm, type Saved } from './SaveForm'
import { planRoad } from './movement-writes'
import type { Access } from './movement-api'

export function PlanForm({ access, equipmentId, onSaved, reload }: {
  access: Access; equipmentId: string; onSaved: Saved; reload: () => void
}) {
  return <details className="entry">
    <summary>Plan a road trip</summary>
    <SaveForm title="Road trip" onSaved={onSaved} reload={reload}
      submit={(fields, signal) => planRoad(access, equipmentId, String(fields.get('reference')), signal)}>
      <p>North Depot → Rail Terminal</p>
      <label>Dispatch reference (optional)<input name="reference" placeholder="DSP-022" /></label>
    </SaveForm>
  </details>
}
