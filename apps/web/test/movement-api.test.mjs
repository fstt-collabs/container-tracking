import test from 'node:test'
import assert from 'node:assert/strict'
import { search, loadTrips, pilotRequest } from '../src/movement-api.ts'
import { equipmentId, plan } from './movement-fixtures.mjs'

const access = { token: 'local-test', expire: () => assert.fail('unexpected expiry') }
const signal = new AbortController().signal
const reply = (value, status = 200) => async () => Response.json(value, { status })

test('looks up a single trimmed number and validates the returned equipment', async () => {
  const id = await search(access, ' mscu1234567 ', signal, async (url, options) => {
    assert.equal(url, '/api/containers/search?number=mscu1234567')
    assert.equal(options.headers.Authorization, 'Bearer local-test')
    assert.equal(options.redirect, 'error')
    return Response.json({ equipmentId, containerNumber: 'MSCU1234567' })
  })
  assert.equal(id, equipmentId)
  await assert.rejects(search(access, ' ', signal), /Enter/)
  await assert.rejects(search(access, 'X&number=Y', signal, async url => {
    assert.ok(url.endsWith('X%26number%3DY'))
    return Response.json({ equipmentId, containerNumber: 'X&number=Y' })
  }), /does not match/)
})

test('reports missing, ambiguous and disabled search separately', async () => {
  for (const [status, code, message] of [[404, 'missing', /No registered/], [404, '', /enabled/], [409, 'ambiguous', /Several/]]) {
    await assert.rejects(search(access, 'ABC', signal, reply({ code }, status)), message)
  }
})

test('rejects unrelated endpoints before sending a credential', async () => {
  for (const url of ['/finality/round', '/containers', '//example.org', '/movements/../health']) {
    await assert.rejects(pilotRequest(access, url, signal, undefined, () => assert.fail()), /Invalid movement/)
  }
})

test('only expires current credentials and forwards cancellation', async () => {
  let expired = 0
  const credentials = { token: 'example', expire: () => expired++ }
  const controller = new AbortController()
  await assert.rejects(loadTrips(credentials, equipmentId, controller.signal, async (_, options) => {
    controller.abort()
    assert.equal(options.signal.aborted, true)
    return new Response(null, { status: 401 })
  }))
  assert.equal(expired, 0)
  await assert.rejects(loadTrips(credentials, equipmentId, signal, reply({}, 401)))
  assert.equal(expired, 1)
})

test('distinguishes empty trips from failures and rejects malformed data', async () => {
  const load = fetcher => loadTrips(access, equipmentId, signal, fetcher)
  assert.deepEqual(await load(reply({ movements: [] })), [])
  assert.equal((await load(reply({ movements: [plan] })))[0].plan.id, plan.id)
  await assert.rejects(load(reply({}, 503)), /unavailable/)
  await assert.rejects(load(async () => new Response('invalid JSON')), /inconsistent/)
})
