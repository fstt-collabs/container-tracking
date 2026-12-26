import test from 'node:test'
import assert from 'node:assert/strict'
import { findTrips } from '../src/trip-search.ts'
import { trip } from '../src/checkpoints.ts'
import { plan, awaiting, corrected, revision, arrival, departure } from './movement-fixtures.mjs'

const trips = [
  trip({ ...plan, id: '423', dispatchReference: null }),
  trip({ ...awaiting, id: '43', reports: [{ ...departure, movementId: '43' }] }),
  trip({ ...corrected, reports: [departure, arrival, { ...revision, evidenceReference: 'TRM-updated' }] }),
]
const ids = (input, filter = 'all') => findTrips(trips, input, filter).map(item => item.plan.id)

test('exact trip IDs do not catch longer IDs and references can repeat', () => {
  assert.deepEqual(ids('#42'), ['42'])
  assert.deepEqual(ids('42'), ['42'])
  assert.deepEqual(ids(' dsp-022 '), ['43', '42'])
  assert.deepEqual(ids('terminal'), ['423', '43', '42'])
  assert.deepEqual(ids('unknown'), [])
})

test('filters intersect with the search and keep the selected history intact', () => {
  assert.deepEqual(ids('north', 'planned'), ['423'])
  assert.deepEqual(ids('dsp', 'awaiting_gate_in'), ['43'])
  assert.deepEqual(ids('dsp', 'gate_in_reported'), ['42'])
  assert.deepEqual(ids('dsp', 'planned'), [])
  assert.deepEqual(ids('  '), ['423', '43', '42'])
})

test('a superseded receipt locates the trip without changing the effective version', () => {
  const [result] = findTrips(trips, 'trm-022', 'all')
  assert.match(result.evidence, /Gate-in #2 \(earlier version\)/)
  assert.equal(result.plan.latestReportId, revision.id)
  assert.deepEqual(ids('TRM'), ['42'])
  assert.deepEqual(ids('updated'), ['42'])
})
