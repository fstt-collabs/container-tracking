export type Gate = 'gate_in' | 'gate_out'
export type SharedGate = {
  report: {
    sharedLegId: string; organizationId: string; facilityId: string; originId: string; destinationId: string
    kind: Gate; keyId: string; versions: { id: string; corrects?: string; occurredAt: string; recordedAt: string }[]
  }
  signature: string
}

export function validSharedGate(value: unknown): value is SharedGate {
  if (!record(value) || typeof value.signature !== 'string' || !record(value.report)) return false
  const r = value.report
  return [r.sharedLegId, r.organizationId, r.facilityId, r.originId, r.destinationId, r.keyId].every(v => typeof v === 'string' && v !== '')
    && (r.kind === 'gate_in' || r.kind === 'gate_out') && Array.isArray(r.versions) && r.versions.length > 0
    && r.versions.every(v => record(v) && validId(v.id) && instant(v.occurredAt) && instant(v.recordedAt))
}
export type Report = {
  details?: string
  id: string
  movementId: string
  kind: Gate
  facilityId: string
  organizationId: string
  authorId: string
  occurredAt: string
  recordedAt: string
  evidenceReference: string | null
  correctsReportId: string | null
  reason: string | null
}

export type Facility = { id: string; name: string }
export type Movement = {
  id: string
  equipmentId: string
  mode: 'road' | 'rail' | 'sea'
  origin: Facility
  destination: Facility
  plannedBy: string
  planningOrganizationId: string
  plannedAt: string
  dispatchReference: string | null
  tripReference?: string
  sharedLegId?: string
  loadState?: 'empty' | 'loaded'
  status: 'planned' | 'awaiting_gate_in' | 'gate_in_reported'
  latestReportId: string | null
  effectiveGateInId: string | null
  effectiveGateOutId: string | null
  reports: Report[]
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

export function validId(id: unknown): id is string {
  return text(id) && /^[1-9]\d*$/.test(id)
}

export function validEquipment(id: unknown): id is string {
  return text(id) && /^0x[0-9a-f]{64}$/i.test(id)
}

export function instant(value: unknown): value is string {
  return text(value) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value))
}

export function facility(value: unknown): value is Facility {
  return record(value) && text(value.id) && text(value.name)
}

export function validReport(r: unknown): r is Report {
  return record(r) && validId(r.id) && validId(r.movementId)
    && (r.kind === 'gate_in' || r.kind === 'gate_out')
    && instant(r.occurredAt) && instant(r.recordedAt)
    && text(r.authorId) && text(r.facilityId) && text(r.organizationId)
    && (r.evidenceReference === null || text(r.evidenceReference))
    && (r.details === undefined || text(r.details))
    && ((r.correctsReportId === null && r.reason === null)
      || (validId(r.correctsReportId) && text(r.reason)))
}

export function validMovement(m: unknown, equipment: string): m is Movement {
  return record(m) && validId(m.id) && validEquipment(m.equipmentId)
    && m.equipmentId.toLowerCase() === equipment.toLowerCase()
    && (m.mode === 'road' || m.mode === 'rail' || m.mode === 'sea') && facility(m.origin) && facility(m.destination)
    && m.origin.id !== m.destination.id && instant(m.plannedAt)
    && text(m.plannedBy) && text(m.planningOrganizationId)
    && (m.dispatchReference === null || text(m.dispatchReference))
    && (m.tripReference === undefined || text(m.tripReference))
    && (m.sharedLegId === undefined || text(m.sharedLegId))
    && (m.loadState === undefined || m.loadState === 'loaded' || m.loadState === 'empty')
    && (m.status === 'planned' || m.status === 'awaiting_gate_in' || m.status === 'gate_in_reported')
    && [m.latestReportId, m.effectiveGateInId, m.effectiveGateOutId].every(id => id === null || validId(id))
    && Array.isArray(m.reports) && m.reports.every(validReport)
}

export function displayTime(value: string) {
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
}

// Local registrations encode the operational number as right-padded bytes32.
// Opaque on-chain keys remain usable through their original links.
export function containerNumber(id: string) {
  if (!validEquipment(id)) return null
  const bytes = id.slice(2).match(/../g)!
  const value = bytes.map(pair => String.fromCharCode(parseInt(pair, 16))).join('').replace(/\0+$/, '')
  return /^[\x20-\x7e]+$/.test(value) && value.trim() ? value.trim() : null
}
