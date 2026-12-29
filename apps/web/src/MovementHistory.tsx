import type { Trip } from './checkpoints'
import { displayTime } from './movement-data'
import { GateHistory } from './ReportVersions'

export function MovementHistory({ trip }: { trip: Trip }) {
  const { plan, arrival, departure } = trip
  const latest = arrival[0] ?? departure[0]
  return <article>
    <div className="trip-heading">
      <h3 className="route">{plan.origin.name} → {plan.destination.name}</h3>
      <p className="hint">Trip #{plan.id} · {plan.dispatchReference ?? 'No dispatch reference'}</p>
      <p className="hint">Planned by {plan.plannedBy} ({plan.planningOrganizationId}) on {displayTime(plan.plannedAt)}</p>
    </div>
    <div className={'checkpoint ' + plan.status}>
      <strong>{arrival.length ? 'Gate-in reported' : departure.length ? 'Awaiting gate-in report' : 'Both gate reports pending'}</strong>
      {latest && <p>Last reported at {arrival.length ? plan.destination.name : plan.origin.name}
        {' · '}{displayTime(latest.occurredAt)}{latest.correctsReportId && ' · Corrected'}</p>}
      {plan.status === 'awaiting_gate_in' && <p>Current location is unknown until the next report.</p>}
    </div>
    <GateHistory label="Gate-out" name={plan.origin.name} versions={departure}/>
    <GateHistory label="Gate-in" name={plan.destination.name} versions={arrival}/>
  </article>
}
