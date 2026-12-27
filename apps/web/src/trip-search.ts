import type { Trip } from './checkpoints.ts'
import type { Movement } from './movement-data.ts'

export const checkpointLabels = {
  planned: 'Both gates pending',
  awaiting_gate_in: 'Awaiting gate-in',
  gate_in_reported: 'Gate-in reported',
} satisfies Record<Movement['status'], string>

export type TripFilter = 'all' | Movement['status']

// Preserve the server's plan order. Matching a prior receipt should locate
// its trip without making that older version the effective checkpoint.
export function findTrips(trips: Trip[], input: string, filter: TripFilter) {
  const query = input.trim().toLowerCase()
  const matches = (value: string | null) => value?.toLowerCase().includes(query)
  const results: { plan: Movement; evidence: string | null }[] = []
  for (const { plan, arrival, departure } of trips) {
    if (filter !== 'all' && plan.status !== filter) continue
    if (!query || query === plan.id || query === '#' + plan.id ||
        [plan.dispatchReference, plan.tripReference ?? null, plan.mode, plan.origin.name, plan.destination.name].some(matches)) {
      results.push({ plan, evidence: null })
      continue
    }
    const match = [...arrival, ...departure].find(report => matches(report.evidenceReference))
    if (match) {
      const gate = match.kind === 'gate_in' ? 'Gate-in' : 'Gate-out'
      const prior = match !== arrival[0] && match !== departure[0]
      results.push({ plan, evidence: gate + ' #' + match.id + (prior ? ' (earlier version)' : '') + ' · ' + match.evidenceReference })
    }
  }
  return results
}
