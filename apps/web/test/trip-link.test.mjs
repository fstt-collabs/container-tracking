import test from 'node:test'
import assert from 'node:assert/strict'
import { tripPath, resolveTrip } from '../src/trip-link.ts'
import { trip } from '../src/checkpoints.ts'
import { equipmentId, corrected, plan } from './movement-fixtures.mjs'

const history = [trip({ ...plan, id: '43' }), trip(corrected)]
const select = query => resolveTrip(history, new URLSearchParams(query))

test('opening a copied link selects the intended trip even after another trip is added', () => {
  const path = tripPath(equipmentId.toUpperCase(), '42')
  assert.equal(path, '/containers/' + equipmentId + '?trip=42')
  assert.equal(select('').trip.plan.id, '43')
  const selected = resolveTrip(history, new URL(path, 'http://localhost').searchParams)
  assert.equal(selected.trip.plan.id, '42')
  assert.equal(selected.trip.arrival[0].id, corrected.effectiveGateInId)
  assert.equal(selected.error, '')
})

test('invalid or unavailable targets never fall back to the newest trip', () => {
  for (const query of ['trip=', 'trip=-1', 'trip=042', 'trip=42&trip=43', 'trip=404', 'trip=42.1']) {
    const result = select(query)
    assert.equal(result.trip, undefined)
    assert.ok(result.error)
  }
  assert.match(resolveTrip([], new URLSearchParams('trip=42')).error, /unavailable/)
  assert.equal(resolveTrip([], new URLSearchParams()).error, '')
})

test('generated links accept only the stable equipment and trip identifiers', () => {
  assert.throws(() => tripPath(equipmentId, '42&token=unwanted'))
  assert.throws(() => tripPath('MSCU1234567', '42'))
  assert.equal(select('trip=42&source=desk').trip.plan.id, '42')
})
