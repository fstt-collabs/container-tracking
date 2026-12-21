import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCustodyHistoryResponse } from '../src/custody-history-data.ts'

const equipmentId = '0x4d53435531323334353637000000000000000000000000000000000000000000'

test('maps the finalized API event names and pending recipient into the view model', () => {
  const actualApiShape = {
    equipmentId,
    owner: '0xowner',
    custodian: '0xcustodian',
    pendingRecipient: '0xrecipient',
    history: [
      { type: 'ContainerRegistered', blockNumber: 2, logIndex: 0, transactionHash: '0xregister' },
      { type: 'CustodyTransferProposed', blockNumber: 3, logIndex: 0, transactionHash: '0xpropose' },
      { type: 'CustodyTransferAccepted', blockNumber: 4, logIndex: 0, transactionHash: '0xaccept' },
    ],
  }

  assert.deepEqual(parseCustodyHistoryResponse(actualApiShape, equipmentId), {
    equipmentId,
    owner: '0xowner',
    custodian: '0xcustodian',
    pendingRecipient: '0xrecipient',
    history: [
      { type: 'registration', blockNumber: 2, logIndex: 0, transactionHash: '0xregister' },
      { type: 'proposal', blockNumber: 3, logIndex: 0, transactionHash: '0xpropose' },
      { type: 'acceptance', blockNumber: 4, logIndex: 0, transactionHash: '0xaccept' },
    ],
  })
})

test('rejects a different equipment ID and malformed event data', () => {
  const response = {
    equipmentId,
    owner: '0xowner',
    custodian: '0xcustodian',
    history: [{ type: 'ContainerRegistered', blockNumber: 2, logIndex: 0, transactionHash: '0xregister' }],
  }

  assert.equal(parseCustodyHistoryResponse(response, `${equipmentId}x`), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, history: [{ ...response.history[0], type: 'Unknown' }] }, equipmentId), null)
  assert.equal(parseCustodyHistoryResponse({ ...response, history: [{ ...response.history[0], blockNumber: -1 }] }, equipmentId), null)
})
