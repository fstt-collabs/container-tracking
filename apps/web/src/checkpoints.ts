import { record, validMovement, type Gate, type Movement, type Report } from './movement-data.ts'

export type Trip = { plan: Movement; departure: Report[]; arrival: Report[] }

function invalid(): never {
  throw new Error('The server returned inconsistent trip history.')
}

// Traverse explicit predecessors from the effective version, newest first.
// A visited set across both gates also detects orphaned and branching versions.
export function trip(plan: Movement): Trip {
  const byId = new Map(plan.reports.map(report => [report.id, report]))
  const seen = new Set<string>()
  function versions(id: string | null, kind: Gate, facility: string) {
    const chain: Report[] = []
    while (id !== null) {
      const report = byId.get(id)
      if (!report || seen.has(id) || report.movementId !== plan.id || report.kind !== kind
        || report.facilityId !== facility || (chain.length && chain[0].organizationId !== report.organizationId)) invalid()
      seen.add(id)
      chain.push(report)
      id = report.correctsReportId
    }
    return chain
  }
  const departure = versions(plan.effectiveGateOutId, 'gate_out', plan.origin.id)
  const arrival = versions(plan.effectiveGateInId, 'gate_in', plan.destination.id)
  const status = arrival.length ? 'gate_in_reported' : departure.length ? 'awaiting_gate_in' : 'planned'
  if (seen.size !== plan.reports.length || status !== plan.status
    || plan.latestReportId !== (plan.effectiveGateInId ?? plan.effectiveGateOutId)) invalid()
  return { plan, departure, arrival }
}

export function parseTrips(value: unknown, equipment: string): Trip[] {
  if (!record(value) || !Array.isArray(value.movements)) invalid()
  const ids = new Set<string>()
  return value.movements.map((m: unknown) => {
    if (!validMovement(m, equipment) || ids.has(m.id)) invalid()
    ids.add(m.id)
    return trip(m)
  })
}
