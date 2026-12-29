import { validMovement, validReport, type Gate } from './movement-data.ts'
import { pilotRequest, PilotError, type Access } from './movement-api.ts'

export function occurrence(local: string, offset: string) {
  const zone = offset.trim()
  const wall = local.length === 16 ? local + ':00' : local
  const parsed = new Date(wall + 'Z')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(wall)
    || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 19) !== wall
    || !/^(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(zone)) {
    throw new Error('Enter a valid date, time and UTC offset such as +01:00.')
  }
  return wall + zone
}

function uncertain(): never {
  throw new PilotError('uncertain', 'Could not verify the saved record. Reload before trying again.')
}

export async function planRoad(access: Access, equipmentId: string, reference: string,
  signal: AbortSignal, fetcher = fetch) {
  return planLeg(access, equipmentId, reference, { originId: 'north-depot', destinationId: 'rail-terminal' }, signal, fetcher)
}

export async function planLeg(access: Access, equipmentId: string, reference: string,
  route: { originId: string; destinationId: string; mode?: string; loadState?: string; tripReference?: string; sharedLegId?: string },
  signal: AbortSignal, fetcher = fetch) {
  if (route.originId === route.destinationId) throw new Error('Choose two different facilities.')
  const result = await pilotRequest(access, '/movements', signal, {
    equipmentId, ...route,
    dispatchReference: reference.trim() || undefined,
  }, fetcher)
  if (!validMovement(result, equipmentId) || result.status !== 'planned') uncertain()
  return result.id
}

type Entry = {
  tripId: string
  kind: Gate
  local: string
  offset: string
  evidence: string
  details?: string
  correction?: { id: string; reason: string }
}

export async function fileGate(access: Access, entry: Entry, signal: AbortSignal, fetcher = fetch) {
  const { tripId, kind, correction } = entry
  if (correction && !correction.reason.trim()) throw new Error('Enter a reason for the correction.')
  const path = correction ? '/reports/' + correction.id + '/corrections' : '/movements/' + tripId + '/reports'
  const result = await pilotRequest(access, path, signal, {
    occurredAt: occurrence(entry.local, entry.offset),
    evidenceReference: entry.evidence.trim() || undefined,
    details: entry.details?.trim() || undefined,
    ...(correction ? { reason: correction.reason.trim() } : { kind }),
  }, fetcher)
  if (!validReport(result) || result.kind !== kind || result.movementId !== tripId
      || result.correctsReportId !== (correction?.id ?? null)) uncertain()
  return tripId
}
