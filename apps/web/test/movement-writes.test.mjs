import test from 'node:test'
import assert from 'node:assert/strict'
import { planRoad, fileGate, occurrence } from '../src/movement-writes.ts'
import { plan, equipmentId, arrival, revision } from './movement-fixtures.mjs'

const signal = new AbortController().signal
const access = { token: 'fake', expire: () => assert.fail() }
const entry = { tripId: '42', kind: 'gate_in', local: '2026-12-15T09:14', offset: '+01:00', evidence: ' TRM-022 ' }

test('requires a valid calendar date and explicit offset', () => {
  assert.equal(occurrence(entry.local, entry.offset), arrival.occurredAt)
  assert.equal(occurrence('2024-02-29T00:00:01', 'Z'), '2024-02-29T00:00:01Z')
  for (const [local, offset] of [['2026-02-29T00:00', 'Z'], [entry.local, ''], [entry.local, '+24:00'], [entry.local, '-01:60']]) {
    assert.throws(() => occurrence(local, offset))
  }
})

test('dispatch sends only the pilot endpoints and available fields', async () => {
  for (const ref of ['  ', ' DSP-022 ']) {
    const id = await planRoad(access, equipmentId, ref, signal, async (url, options) => {
      assert.equal(url, '/api/movements')
      assert.equal(options.method, 'POST')
      assert.deepEqual(JSON.parse(options.body), {
        equipmentId, originId: 'north-depot', destinationId: 'rail-terminal',
        ...(ref.trim() && { dispatchReference: 'DSP-022' }),
      })
      return Response.json(plan, { status: 201 })
    })
    assert.equal(id, plan.id)
  }
})

test('gate writes omit identity, entry time and protected links', async () => {
  const write = async (url, options) => {
    assert.equal(url, '/api/movements/42/reports')
    assert.deepEqual(JSON.parse(options.body), {
      kind: 'gate_in', occurredAt: arrival.occurredAt, evidenceReference: 'TRM-022',
    })
    return Response.json(arrival, { status: 201 })
  }
  assert.equal(await fileGate(access, entry, signal, write), '42')
})

test('corrections target the effective report with a reason', async () => {
  const fix = { ...entry, local: '2026-12-15T09:12', correction: { id: arrival.id, reason: ' Checked ' } }
  await fileGate(access, fix, signal, async (url, options) => {
    assert.equal(url, '/api/reports/2/corrections')
    assert.deepEqual(JSON.parse(options.body), {
      reason: 'Checked', occurredAt: revision.occurredAt, evidenceReference: 'TRM-022',
    })
    return Response.json(revision, { status: 201 })
  })
  fix.correction.reason = ' '
  await assert.rejects(fileGate(access, fix, signal), /reason/)
})

test('conflicts, forbidden writes and uncertain saves do not auto-retry', async () => {
  const responses = [
    { status: 409, responseCode: 'stale_report', code: 'stale_report' },
    { status: 409, responseCode: 'duplicate_gate', code: 'duplicate_gate' },
    { status: 409, responseCode: '', code: 'conflict' },
    { status: 403, responseCode: 'forbidden', code: 'forbidden' },
    { status: 201, responseCode: '', code: 'uncertain' },
    { status: 200, responseCode: '', code: 'uncertain' },
    { status: 503, responseCode: 'unavailable', code: 'uncertain' },
    { status: 502, responseCode: '', code: 'uncertain' },
    { status: 0, responseCode: '', code: 'network' },
  ]
  for (const { status, responseCode, code } of responses) {
    let calls = 0
    await assert.rejects(fileGate(access, entry, signal, async () => {
      calls++
      if (!status) throw new Error()
      return Response.json({ code: responseCode }, { status })
    }), { code })
    assert.equal(calls, 1)
  }
})
