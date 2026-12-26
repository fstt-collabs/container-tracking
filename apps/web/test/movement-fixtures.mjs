export const equipmentId = '0x4d53435531323334353637' + '00'.repeat(21)

export const plan = {
  id: '42', equipmentId, mode: 'road', dispatchReference: 'DSP-022',
  origin: { id: 'north-depot', name: 'North Depot' },
  destination: { id: 'rail-terminal', name: 'Rail Terminal' },
  plannedBy: 'dispatcher', planningOrganizationId: 'pilot-dispatch',
  plannedAt: '2026-12-15T08:00:00+01:00', status: 'planned',
  latestReportId: null, effectiveGateOutId: null, effectiveGateInId: null, reports: [],
}

export const departure = {
  id: '1', movementId: plan.id, kind: 'gate_out',
  occurredAt: '2026-12-15T08:18:00+01:00', recordedAt: '2026-12-15T08:22:00+01:00',
  facilityId: plan.origin.id, organizationId: 'depot-org', authorId: 'depot-1',
  evidenceReference: null, correctsReportId: null, reason: null,
}

export const arrival = {
  ...departure, id: '2', kind: 'gate_in', facilityId: plan.destination.id,
  organizationId: 'terminal-org', authorId: 'terminal-1', evidenceReference: 'TRM-022',
  occurredAt: '2026-12-15T09:14:00+01:00', recordedAt: '2026-12-15T12:40:00+01:00',
}

export const revision = {
  ...arrival, id: '3', correctsReportId: arrival.id, reason: 'Verified receipt',
  authorId: 'terminal-2', occurredAt: '2026-12-15T09:12:00+01:00',
  recordedAt: '2026-12-15T13:05:00+01:00',
}

export const awaiting = {
  ...plan, reports: [departure], status: 'awaiting_gate_in',
  latestReportId: departure.id, effectiveGateOutId: departure.id,
}
export const corrected = {
  ...awaiting, status: 'gate_in_reported', effectiveGateInId: revision.id,
  latestReportId: revision.id, reports: [departure, arrival, revision],
}
