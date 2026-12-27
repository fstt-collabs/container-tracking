import type { CustodyHistoryView } from './custody-history-data'
import type { Journey } from './journey'
import type { Report } from './movement-data'
import { trip } from './checkpoints'

// Read-only teaching example. Never included in registry searches or API writes.
const equipmentId = '0x' + '4d53435536363339383730'.padEnd(64, '0')
const depot = { name: 'Madrid Inland Depot', id: 'madrid' }
const port = { name: 'Port of Valencia, Spain', id: 'valencia' }
const destination = { name: 'Port of Genoa, Italy', id: 'genoa' }
const tripReference = 'TRP-2026-0842'
const owner = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const custodian = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
export const sampleContainer: CustodyHistoryView = {
  equipmentId, owner, custodian, lifecycle: { held: false, retired: false },
  history: [
    { type: 'registration', occurredAt: '2026-06-11T08:00:00Z', blockNumber: 18290, logIndex: 0, transactionHash: '0x' + '13b9'.repeat(16) },
    { type: 'proposal', occurredAt: '2026-06-17T08:45:00Z', blockNumber: 18341, logIndex: 0, transactionHash: '0x' + '41a0'.repeat(16) },
    { type: 'acceptance', occurredAt: '2026-06-17T09:12:00Z', blockNumber: 18343, logIndex: 0, transactionHash: '0x' + 'bc60'.repeat(16) },
  ],
}
function report(id: string, movementId: string, kind: Report['kind'], facilityId: string, occurredAt: string): Report {
  return { id, movementId, kind, facilityId, organizationId: facilityId + '-terminal', authorId: 'operator-4',
    occurredAt, recordedAt: occurredAt, correctsReportId: null, evidenceReference: 'EIR-84' + id, reason: null }
}
const plan = { equipmentId, tripReference, plannedBy: 'dispatch-1', planningOrganizationId: 'Iberia Logistics', loadState: 'loaded' } as const
export const sampleJourney: Journey = {
  facilities: [depot, port, destination],
  trips: [
    trip({ ...plan, id: '32', origin: port, destination, mode: 'sea', plannedAt: '2026-06-16T06:30:00Z',
      dispatchReference: 'VLC-GOA-32', status: 'awaiting_gate_in', latestReportId: '3',
      effectiveGateOutId: '3', effectiveGateInId: null,
      reports: [report('3', '32', 'gate_out', port.id, '2026-06-17T14:30:00Z')] }),
    trip({ ...plan, id: '31', origin: depot, destination: port, mode: 'road', plannedAt: '2026-06-16T06:00:00Z',
      dispatchReference: 'MAD-VLC-31', status: 'gate_in_reported', latestReportId: '2',
      effectiveGateOutId: '1', effectiveGateInId: '2', reports: [
        report('1', '31', 'gate_out', depot.id, '2026-06-16T11:25:00Z'),
        report('2', '31', 'gate_in', port.id, '2026-06-16T16:40:00Z'),
      ] }),
  ],
  operations: [
    { id: '1', tripReference, kind: 'inspected', facilityId: port.id, authorId: 'inspector-2', organizationId: 'Valencia Terminal',
      occurredAt: '2026-06-17T07:20:00Z', recordedAt: '2026-06-17T07:35:00Z', details: 'Seal intact. Cleared for loading.', evidenceReference: 'INSP-924' },
    { id: '2', tripReference, kind: 'loaded', facilityId: port.id, authorId: 'operator-4', organizationId: 'Valencia Terminal',
      occurredAt: '2026-06-17T11:05:00Z', recordedAt: '2026-06-17T11:08:00Z', details: 'Loaded aboard MV Adriatic Star.', evidenceReference: 'LFT-117' },
  ],
}
