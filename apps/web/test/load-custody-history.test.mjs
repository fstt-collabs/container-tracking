import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCustodyHistory } from '../src/load-custody-history.ts'

const equipmentId = '0x4d53435531323334353637000000000000000000000000000000000000000000'
const response = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})

test('requests the detail URL with the route abort signal and separates not-found', async () => {
  const controller = new AbortController()
  let requestedUrl
  let requestedSignal
  const result = await loadCustodyHistory(equipmentId, controller.signal, async (url, init) => {
    requestedUrl = url
    requestedSignal = init.signal
    return response(404, {})
  })

  assert.equal(requestedUrl, `/api/containers/${equipmentId}`)
  assert.equal(requestedSignal, controller.signal)
  assert.deepEqual(result, { status: 'not-found' })
})

test('returns a distinct failure for an unavailable detail API', async () => {
  const result = await loadCustodyHistory(equipmentId, new AbortController().signal, async () => response(503, {}))

  assert.deepEqual(result, { status: 'failure', message: 'Request failed (503)' })
})

test('reports invalid successful responses and network failures', async () => {
  const invalid = await loadCustodyHistory(equipmentId, new AbortController().signal, async () => response(200, { equipmentId }))
  const offline = await loadCustodyHistory(equipmentId, new AbortController().signal, async () => {
    throw new Error('connection refused')
  })

  assert.deepEqual(invalid, { status: 'failure', message: 'The server returned an invalid custody history' })
  assert.deepEqual(offline, { status: 'failure', message: 'connection refused' })
})
