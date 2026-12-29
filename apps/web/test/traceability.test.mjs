import assert from 'node:assert/strict'
import test from 'node:test'
import { trip } from '../src/checkpoints.ts'
import { parseCustodyHistoryResponse } from '../src/custody-history-data.ts'
import { trace, validOperation } from '../src/journey.ts'
import { planLeg } from '../src/movement-writes.ts'
import { encodeNumber, send, waitForFinality } from '../src/wallet.ts'
import { corrected, equipmentId, revision, plan } from './movement-fixtures.mjs'

const owner = '0x' + '12'.repeat(20)
const hash = '0x' + 'af'.repeat(32)
const state = {
  equipmentId, owner, custodian: owner, lifecycle: { held: true, retired: false, pickupParty: owner },
  history: [
    { type: 'ContainerRegistered', transactionHash: hash, logIndex: 0, blockNumber: 2 },
    { type: 'HoldPlaced', transactionHash: hash, logIndex: 1, blockNumber: 2, party: owner },
  ],
}
const op = {
  id: '8', kind: 'inspected', tripReference: '123', details: 'Inspected seal', evidenceReference: null,
  authorId: 'inspector', organizationId: 'depot', occurredAt: '2026-12-15T08:00:00Z', recordedAt: '2026-12-17T10:00:00Z',
}
test('effective checkpoints and milestones use occurrence time and preserve revision evidence across trips', () => {
  const view = parseCustodyHistoryResponse(state, equipmentId)
  assert.deepEqual(view.lifecycle, state.lifecycle)
  const rows = trace(view, {
    trips: [trip({ ...plan, id: '43', plannedAt: '2026-12-15T15:00:00Z' }), trip(corrected)],
    operations: [op], facilities: [],
  })
  assert.deepEqual(rows.map(row => row.title), [
    'Road leg planned', 'Gate-in reported', 'Inspection completed', 'Gate-out reported',
    'Road leg planned', 'Hold placed', 'Container registered',
  ])
  assert.equal(rows[1].time, revision.occurredAt)
  assert.deepEqual(rows[1].versions.map(v => v.id), ['3', '2'])
  assert.equal(rows[5].event.party, owner)
  assert.equal(rows[5].time, undefined)
})

test('rejects malformed lifecycle and operational data', () => {
  assert.equal(parseCustodyHistoryResponse({ ...state, lifecycle: { held: 'false', retired: true } }, equipmentId), null)
  assert.equal(validOperation(op), true)
  assert.equal(validOperation({ ...op, kind: 'unknown' }), false)
  assert.equal(validOperation({ ...op, occurredAt: 'not a time' }), false)
})

test('rail planning includes load state and reference and rejects identical endpoints', async () => {
  const access = { token: 'test', expire: assert.fail }
  const route = { mode: 'rail', originId: 'north-depot', destinationId: 'rail-terminal', loadState: 'loaded', tripReference: 'M-3' }
  const signal = new AbortController().signal
  const created = await planLeg(access, equipmentId, ' DSP ', route, signal, async (url, options) => {
    assert.equal(url, '/api/movements')
    assert.deepEqual(JSON.parse(options.body), { equipmentId, dispatchReference: 'DSP', ...route })
    return Response.json({ ...plan, ...route }, { status: 201 })
  })
  assert.equal(created, plan.id)
  await assert.rejects(planLeg(access, equipmentId, '', { ...route, originId: route.destinationId }, signal), /different/)
})

test('wallet actions require the configured chain and a matching finalized event', async t => {
  assert.equal(encodeNumber(' mscu1234567 '), equipmentId)
  assert.throws(() => encodeNumber('MSCU'), /four letters/)
  const signal = new AbortController().signal
  const tx = { to: owner, value: '0x0', data: '0x1f2b6f23' + equipmentId.slice(2) }
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('health') ? {chainId: 84532} : url.endsWith('transaction') ? tx : state))
  const calls = []
  let chain = '0x1'
  const wallet = { async request({ method, params }) {
    calls.push(method)
    if (method === 'eth_requestAccounts') return [owner]
    if (method === 'eth_chainId') return chain
    if (method === 'eth_getTransactionReceipt') return { status: '0x1' }
    assert.deepEqual(params, [{ from: owner, ...tx }])
    return hash
  } }
  await assert.rejects(send(wallet, equipmentId, 'retire', [], signal), /84532/)
  assert.ok(!calls.includes('eth_sendTransaction'))
  chain = '0x14a34'
  assert.equal(await send(wallet, equipmentId, 'retire', [], signal), hash)
  await waitForFinality(wallet, equipmentId, hash, signal)
  await assert.rejects(waitForFinality({ request: async () => ({ status: '0x0' }) }, equipmentId, hash, signal), /reverted/)
})
