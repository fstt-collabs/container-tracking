import assert from 'node:assert/strict'
import test from 'node:test'
import { orderedCustodyHistory, parseCustodyHistoryResponse } from '../src/custody-history-data.ts'

const equipmentId = '0x4d53435531323334353637000000000000000000000000000000000000000000'
const owner = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const custodian = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'
const recipient = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc'
const registerHash = `0x${'1'.repeat(64)}`
const proposalHash = `0x${'2'.repeat(64)}`
const acceptanceHash = `0x${'3'.repeat(64)}`

test('maps the finalized API event names and pending recipient into the view model', () => {
  const actualApiShape = {
    equipmentId,
    owner,
    custodian,
    pendingRecipient: recipient,
    history: [
      { type: 'ContainerRegistered', blockNumber: 2, logIndex: 0, transactionHash: registerHash },
      { type: 'CustodyTransferProposed', blockNumber: 3, logIndex: 0, transactionHash: proposalHash },
      { type: 'CustodyTransferAccepted', blockNumber: 4, logIndex: 0, transactionHash: acceptanceHash },
    ],
  }

  assert.deepEqual(parseCustodyHistoryResponse(actualApiShape, equipmentId), {
    equipmentId,
    owner,
    custodian,
    pendingRecipient: recipient,
    history: [
      { type: 'registration', blockNumber: 2, logIndex: 0, transactionHash: registerHash },
      { type: 'proposal', blockNumber: 3, logIndex: 0, transactionHash: proposalHash },
      { type: 'acceptance', blockNumber: 4, logIndex: 0, transactionHash: acceptanceHash },
    ],
  })
})

test('rejects a different equipment ID and malformed event data', () => {
  const response = {
    equipmentId,
    owner,
    custodian,
    history: [{ type: 'ContainerRegistered', blockNumber: 2, logIndex: 0, transactionHash: registerHash }],
  }

  assert.equal(parseCustodyHistoryResponse(response, `${equipmentId}x`), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, history: [{ ...response.history[0], type: 'Unknown' }] }, equipmentId), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, history: [{ ...response.history[0], blockNumber: -1 }] }, equipmentId), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, owner: '0xowner' }, equipmentId), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, history: [{ ...response.history[0], transactionHash: '0xshort' }] }, equipmentId), null)
})

test('accepts an empty finalized history with no pending recipient', () => {
  const view = parseCustodyHistoryResponse({ equipmentId, owner, custodian, history: [] }, equipmentId)

  assert.deepEqual(view, { equipmentId, owner, custodian, history: [] })
})

test('accepts the canonical API response for an uppercase detail URL', () => {
  const response = { equipmentId, owner, custodian, history: [] }

  assert.deepEqual(parseCustodyHistoryResponse(response, equipmentId.toUpperCase()), response)
})

test('orders events by block and log index without mutating the input', () => {
  const history = [
    { type: 'acceptance', blockNumber: 4, logIndex: 1, transactionHash: '0xaccept' },
    { type: 'proposal', blockNumber: 3, logIndex: 4, transactionHash: '0xproposal-late' },
    { type: 'registration', blockNumber: 2, logIndex: 0, transactionHash: '0xregister' },
    { type: 'proposal', blockNumber: 3, logIndex: 0, transactionHash: '0xproposal-early' },
  ]

  assert.deepEqual(orderedCustodyHistory(history).map((entry) => entry.transactionHash), [
    '0xregister', '0xproposal-early', '0xproposal-late', '0xaccept',
  ])
  assert.equal(history[0].transactionHash, '0xaccept')
})
