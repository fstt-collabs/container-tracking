import type { Trip } from './checkpoints.ts'
import type { CustodyHistoryView, CustodyHistoryEntry } from './custody-history-data.ts'
import { facility, instant, record, validId, validSharedGate, type Facility, type Report, type SharedGate } from './movement-data.ts'
import { loadTrips, pilotRequest, type Access } from './movement-api.ts'

export const milestones = {
  commissioned: 'Commissioned', allocated: 'Allocated', loaded: 'Loaded', sealed: 'Sealed',
  inspected: 'Inspection completed', damage_reported: 'Damage reported', document_recorded: 'Document recorded',
  delivered: 'Delivered', unloaded: 'Unloaded', empty_returned: 'Returned empty', stored: 'In storage',
  reassigned: 'Reassigned', maintenance_started: 'Maintenance started', maintenance_completed: 'Maintenance completed',
  returned_to_service: 'Returned to service', trip_closed: 'Trip closed',
}
export const custodyLabels = {
  registration: 'Container registered', proposal: 'Handover proposed', acceptance: 'Handover accepted',
  'pickup-authorized': 'Pickup authorized', 'pickup-revoked': 'Pickup authorization revoked',
  'hold-placed': 'Hold placed', 'hold-cleared': 'Hold cleared',
  'ownership-transferred': 'Ownership transferred', retired: 'Container retired',
  'vessel-arrived': 'Vessel arrival recorded', 'terminal-received': 'Container received by terminal',
  'port-storage': 'Port storage recorded', 'port-inspection-passed': 'Port inspection passed',
  'port-inspection-failed': 'Port inspection failed', 'port-exit-authorized': 'Customs authorized port exit',
  'port-exited': 'Port exit recorded', 'port-delivered': 'Recipient confirmed delivery',
  'port-cycle-closed': 'Empty return confirmed · port cycle closed', 'port-incident': 'Port incident reported',
  'port-dispute': 'Port dispute opened', 'port-case-qualified': 'Port case qualified',
  'port-case-upheld': 'Port case upheld', 'port-case-dismissed': 'Port case dismissed',
}
export type Operation = {
  id: string; kind: keyof typeof milestones; recordedAt: string; occurredAt: string
  tripReference: string | null; facilityId?: string; details: string | null; evidenceReference: string | null
  authorId: string; organizationId: string
}
export function validOperation(o: unknown): o is Operation {
  return record(o) && validId(o.id) && typeof o.kind === 'string' && Object.hasOwn(milestones, o.kind)
    && instant(o.occurredAt) && instant(o.recordedAt) && typeof o.authorId === 'string'
    && typeof o.organizationId === 'string' && (o.facilityId === undefined || typeof o.facilityId === 'string')
    && [o.tripReference, o.details, o.evidenceReference].every(v => v === null || typeof v === 'string')
}
export type Journey = { trips: Trip[]; operations: Operation[]; facilities: Facility[]; sharedGates?: SharedGate[] }

export async function loadJourney(access: Access, id: string, signal: AbortSignal): Promise<Journey> {
  const [trips, ops, sites, shared] = await Promise.all([
    loadTrips(access, id, signal), pilotRequest(access, `/containers/${id}/operations`, signal),
    pilotRequest(access, '/facilities', signal),
    access.organization ? pilotRequest(access, `/containers/${id}/shared-gates`, signal) : { reports: [] },
  ])
  if (!record(ops) || !Array.isArray(ops.operations) || !ops.operations.every(validOperation)
    || !record(sites) || !Array.isArray(sites.facilities) || !sites.facilities.every(facility)
    || !record(shared) || !Array.isArray(shared.reports) || !shared.reports.every(validSharedGate)) {
    throw new Error('Invalid milestone or facility data. Reload to try again.')
  }
  return { trips, operations: ops.operations, facilities: sites.facilities, sharedGates: shared.reports }
}

export type Entry = {
  id: string; time?: string; title: string; subtitle: string; category: 'Movement' | 'Custody' | 'Operations'
  trip?: Trip; versions?: Report[]; event?: CustodyHistoryEntry; operation?: Operation
  sharedGate?: SharedGate
}
export function trace(container: CustodyHistoryView, journey?: Journey): Entry[] {
  const rows: Entry[] = container.history.map(event => ({
    id: 'block-' + event.transactionHash + '-' + event.logIndex, category: event.port ? 'Operations' : 'Custody', event,
    time: event.occurredAt, title: custodyLabels[event.type],
    subtitle: `Block #${event.blockNumber} · Log ${event.logIndex}`,
  }))
  for (const trip of journey?.trips ?? []) {
    const { plan, departure, arrival } = trip
    rows.push({
      id: 'plan-' + plan.id, time: plan.plannedAt, category: 'Movement', trip,
      title: `${plan.mode[0].toUpperCase() + plan.mode.slice(1)} leg planned`,
      subtitle: `${plan.origin.name} → ${plan.destination.name}`,
    })
    for (const versions of [departure, arrival]) {
      if (!versions.length) continue
      const current = versions[0]
      const leaving = current.kind === 'gate_out'
      const place = leaving ? plan.origin : plan.destination
      rows.push({
        id: 'report-' + current.id, time: current.occurredAt, category: 'Movement', trip, versions,
        title: leaving ? 'Gate-out reported' : 'Gate-in reported', subtitle: place.name,
      })
    }
  }
  for (const operation of journey?.operations ?? []) {
    const site = journey?.facilities.find(f => f.id === operation.facilityId)
    rows.push({
      id: 'op-' + operation.id, time: operation.occurredAt, category: 'Operations', operation,
      title: milestones[operation.kind], subtitle: site?.name ?? operation.organizationId,
    })
  }
  for (const sharedGate of journey?.sharedGates ?? []) {
    const { report } = sharedGate
    const site = journey?.facilities.find(f => f.id === report.facilityId)
    rows.push({
      id: `shared-${report.sharedLegId}-${report.kind}`, time: report.versions.at(-1)!.occurredAt,
      category: 'Movement', sharedGate,
      title: report.kind === 'gate_out' ? 'Partner gate-out reported' : 'Partner gate-in reported',
      subtitle: `${site?.name ?? report.facilityId} · ${report.organizationId}`,
    })
  }
  // Chain events with no wall clock stay in their own block-ordered group.
  return rows.sort((a, b) => {
    if (a.time && b.time) return Date.parse(b.time) - Date.parse(a.time)
    if (a.time || b.time) return a.time ? -1 : 1
    return b.event!.blockNumber - a.event!.blockNumber || b.event!.logIndex - a.event!.logIndex
  })
}
