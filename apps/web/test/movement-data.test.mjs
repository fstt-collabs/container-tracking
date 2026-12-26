import test from 'node:test'
import assert from 'node:assert/strict'
import { containerNumber, displayTime } from '../src/movement-data.ts'
import { parseTrips } from '../src/checkpoints.ts'
import { equipmentId, plan, departure, awaiting, arrival, revision, corrected } from './movement-fixtures.mjs'

const parse = (...movements) => parseTrips({ movements }, equipmentId)

test('preserves trip identity when references repeat', () => {
  assert.deepEqual(parse(), [])
  const [newer, older] = parse({ ...plan, id: '43' }, awaiting)
  assert.equal(newer.departure.length, 0)
  assert.equal(older.departure[0], departure)
  assert.equal(older.arrival.length, 0)
})

test('resolves corrected arrival even with missing or later-entered departure', () => {
  const [trip] = parse({ ...corrected, reports: [revision, arrival, departure] })
  assert.deepEqual(trip.arrival, [revision, arrival])
  const [partial] = parse({ ...corrected, effectiveGateOutId: null, reports: [arrival, revision] })
  assert.deepEqual(partial.arrival, trip.arrival)
  assert.equal(displayTime(revision.occurredAt), '2026-12-15 08:12:00 UTC')
})

test('rejects broken, ambiguous or foreign trip histories', () => {
  for (const patch of [
    { equipmentId: '0x' + 'ab'.repeat(32) }, { plannedAt: 'yesterday' }, { id: '00' },
    { latestReportId: '1' }, { effectiveGateInId: '10' }, { status: 'planned' },
    ...[{ movementId: '9' }, { kind: 'gate_out' }, { facilityId: 'other' },
        { correctsReportId: '3' }, { correctsReportId: '1' }, { organizationId: 'other' },
        { reason: '' }, { authorId: null }, { recordedAt: '2026-10-11' }]
      .map(fields => ({ reports: [departure, arrival, { ...revision, ...fields }] })),
    { reports: [...corrected.reports, { ...revision, id: '4' }] },
  ]) assert.throws(() => parse({ ...corrected, ...patch }))
  assert.throws(() => parse(plan, plan))
})

test('renders padded numbers without guessing opaque identifiers', () => {
  assert.equal(containerNumber(equipmentId), 'MSCU1234567')
  assert.equal(containerNumber('0x' + 'ff'.repeat(32)), null)
  assert.equal(containerNumber('0x' + '00'.repeat(32)), null)
})
