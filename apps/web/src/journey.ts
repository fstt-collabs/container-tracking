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

// Explain the effect of the event at the time it was recorded. Current
// restrictions and next actions are derived separately from the whole history.
const descriptions: Record<CustodyHistoryEntry['type'], string> = {
  registration: 'The owner and first custodian were recorded.',
  proposal: 'The receiving party was asked to take custody.',
  acceptance: 'The receiving party accepted responsibility for the container.',
  'pickup-authorized': 'The owner named a party to collect the container.',
  'pickup-revoked': 'The previous pickup authorization was withdrawn.',
  'hold-placed': 'The owner suspended custody transfers.',
  'hold-cleared': 'The owner lifted the transfer restriction.',
  'ownership-transferred': 'The container changed owners without changing custody.',
  retired: 'The container was withdrawn from service.',
  'vessel-arrived': 'The vessel declared the receiving terminal and delivery recipient.',
  'terminal-received': 'The terminal confirmed receipt. The storage allowance started.',
  'port-storage': 'The terminal recorded the yard location for inspection.',
  'port-inspection-passed': 'The inspection cleared the container for customs review.',
  'port-inspection-failed': 'The container could not leave the terminal after inspection.',
  'port-exit-authorized': 'Customs approved the carrier and recorded the release document.',
  'port-exited': 'The carrier collected the container. The return allowance started.',
  'port-delivered': 'The recipient acknowledged delivery of the shipment.',
  'port-cycle-closed': 'The terminal received the empty container and stopped detention charges.',
  'port-incident': 'An incident was submitted for independent review.',
  'port-dispute': 'A party challenged the shipment record. Further progress was suspended.',
  'port-case-qualified': 'An independent authority assigned a severity to the case.',
  'port-case-upheld': 'The authority accepted the claim and closed this case.',
  'port-case-dismissed': 'The authority dismissed the claim and closed this case.',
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

const actorRoles: Partial<Record<CustodyHistoryEntry['type'], string>> = {
  'vessel-arrived': 'Vessel operator', 'terminal-received': 'Terminal', 'port-storage': 'Terminal',
  'port-exited': 'Carrier', 'port-delivered': 'Recipient', 'port-cycle-closed': 'Terminal',
  'port-exit-authorized': 'Customs', 'port-inspection-passed': 'Port authority', 'port-inspection-failed': 'Port authority',
  'pickup-authorized': 'Pickup party', 'ownership-transferred': 'New owner',
}

export function eventParties(event: CustodyHistoryEntry): [string, string][] {
  const parties: [string, string][] = []
  if (event.owner) parties.push(['Original owner', event.owner])
  if (event.custodian) parties.push(['First custodian', event.custodian])
  if (event.outgoingCustodian) parties.push(['From', event.outgoingCustodian])
  if (event.incomingCustodian) parties.push([event.type === 'proposal' ? 'Proposed recipient' : 'To', event.incomingCustodian])
  if (event.party && !/^0x0{40}$/i.test(event.party)) parties.push([actorRoles[event.type] ?? 'Recorded by', event.party])
  return parties
}

export type Entry = {
  id: string; time?: string; title: string; subtitle: string; category: 'Movement' | 'Custody' | 'Operations'
  trip?: Trip; versions?: Report[]; event?: CustodyHistoryEntry; operation?: Operation
  sharedGate?: SharedGate
}
export function trace(container: CustodyHistoryView, journey?: Journey): Entry[] {
  // Use roles only when the same wallet has a single known port role in this history.
  const roles = new Map<string, string | undefined>()
  for (const event of container.history) {
    const role = actorRoles[event.type]
    if (!event.port || !event.party || !role) continue
    const key = event.party.toLowerCase()
    roles.set(key, roles.has(key) && roles.get(key) !== role ? undefined : role)
  }
  function party(address: string) {
    const role = roles.get(address.toLowerCase())
    return `${role ? role + ' ' : ''}${address.slice(0, 6)}…${address.slice(-4)}`
  }
  function describe(event: CustodyHistoryEntry) {
    if (event.outgoingCustodian && event.incomingCustodian)
      return `${party(event.outgoingCustodian)} → ${party(event.incomingCustodian)}`
    if (event.owner && event.custodian) return `Owner ${party(event.owner)} · First custodian ${party(event.custodian)}`
    const description = descriptions[event.type]
    if (event.port?.caseId) return `Case #${event.port.caseId} · ${description}`
    if (event.party && ['pickup-authorized', 'ownership-transferred'].includes(event.type))
      return `${actorRoles[event.type]}: ${party(event.party)}`
    return description
  }
  const rows: Entry[] = container.history.map(event => ({
    id: 'block-' + event.transactionHash + '-' + event.logIndex, category: event.port ? 'Operations' : 'Custody', event,
    time: event.occurredAt, title: custodyLabels[event.type],
    subtitle: describe(event),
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
