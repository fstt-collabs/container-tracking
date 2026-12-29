import assert from 'node:assert/strict'
import test from 'node:test'
import { portState, deadline } from '../src/port-state.ts'

const event = (type, blockNumber, caseId, cycle = '1') => ({
  type, blockNumber, logIndex: 0, port: { cycle, caseId },
})

test('guidance distinguishes a custody proposal, acceptance and the release document', () => {
  const container = { custodian: 'terminal', history: [event('port-exit-authorized', 1)] }
  const terms = { carrier: 'carrier' }
  assert.match(portState(container, terms).next, /propose handover/)
  container.pendingRecipient = 'carrier'
  assert.equal(portState(container, terms).status, 'Handover pending')
  assert.match(portState(container, terms).next, /accept the handover/)
  container.custodian = 'carrier'
  assert.match(portState(container, terms).next, /document hash/)
  assert.equal(deadline('3600'), 'Thu, 01 Jan 1970 01:00:00 GMT')
})

test('cases block in ledger order until all decisions are recorded and reset on reuse', () => {
  const c = { history: [
    event('port-case-qualified', 5, '2'), event('port-case-upheld', 4, '1'),
    event('port-dispute', 3, '2'), event('port-incident', 2, '1'), event('port-storage', 1),
  ] }
  assert.equal(portState(c).open.size, 1)
  assert.equal(portState(c).blocked, true)
  assert.equal(portState(c).status, 'Case open')
  assert.match(portState(c).next, /resolve dispute #2/)
  c.history.push(event('port-case-dismissed', 6, '2'))
  assert.equal(portState(c).blocked, false)
  assert.equal(portState(c).status, 'In storage')
  assert.match(portState(c).next, /inspection result/)
  c.history.push(event('port-cycle-closed', 7), event('vessel-arrived', 8, undefined, '2'))
  assert.equal(portState(c).incidents, 0)
})
