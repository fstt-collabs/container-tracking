import { record, validEquipment } from './movement-data.ts'
import { loadCustodyHistory } from './load-custody-history.ts'

export const actions = {
  register: ['Register container', 'Owner', 'First custodian'],
  proposeCustody: ['Propose handover', 'Next custodian'],
  acceptCustody: ['Accept handover'],
  authorizePickup: ['Authorize pickup', 'Pickup party'],
  revokePickup: ['Revoke pickup'],
  placeHold: ['Place hold'],
  clearHold: ['Clear hold'],
  transferOwnership: ['Transfer ownership', 'New owner'],
  retire: ['Retire container'],
} as const
export type Action = keyof typeof actions
export type Wallet = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
export function encodeNumber(value: string) {
  const number = value.trim().toUpperCase()
  if (!/^[A-Z]{4}\d{7}$/.test(number)) throw new Error('Use four letters followed by seven digits.')
  return '0x' + Array.from(number, char => char.charCodeAt(0).toString(16)).join('').padEnd(64, '0')
}
export async function send(wallet: Wallet | undefined, id: string, action: Action, addresses: string[], signal: AbortSignal) {
  if (!wallet) throw new Error('Install a browser wallet and connect it to Anvil (chain 31337).')
  if (!validEquipment(id)) throw new Error('Invalid equipment ID.')
  const accounts = await wallet.request({ method: 'eth_requestAccounts' })
  if (!Array.isArray(accounts) || !accounts[0]) throw new Error('Choose a signing account.')
  const response = await fetch(`/api/containers/${id}/transaction`, {
    method: 'POST', signal, redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, addresses }),
  })
  if (!response.ok) throw new Error(response.status === 400 ? 'Check the wallet addresses.' : 'Registry unavailable.')
  const tx = await response.json()
  if (!record(tx) || typeof tx.to !== 'string' || !/^0x[\da-f]{40}$/i.test(tx.to)
    || tx.value !== '0x0' || typeof tx.data !== 'string' || !/^0x[\da-f]+$/i.test(tx.data)
    || tx.data.slice(10, 74) !== id.slice(2).toLowerCase()) throw new Error('Invalid transaction response.')
  if (Number(await wallet.request({ method: 'eth_chainId' })) !== 31337) throw new Error('Switch to Anvil (chain 31337).')
  signal.throwIfAborted()
  const hash = await wallet.request({ method: 'eth_sendTransaction', params: [
    { from: accounts[0], to: tx.to, data: tx.data, value: tx.value },
  ] })
  if (typeof hash !== 'string' || !/^0x[\da-f]{64}$/i.test(hash)) throw new Error('Check transaction status in your wallet.')
  return hash
}

export async function waitForFinality(wallet: Wallet, id: string, hash: string, signal: AbortSignal) {
  for (let i = 0; i < 30; i++) {
    signal.throwIfAborted()
    const receipt = await wallet.request({ method: 'eth_getTransactionReceipt', params: [hash] })
    if (record(receipt) && Number(receipt.status) === 0) throw new Error('Transaction reverted. Check the signer and container state.')
    if (record(receipt) && Number(receipt.status) === 1) {
      const result = await loadCustodyHistory(id, signal)
      if (result.status === 'ready' && result.container.history.some(e => e.transactionHash.toLowerCase() === hash.toLowerCase())) return
    }
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  throw new Error('Finality pending. Check your wallet and refresh the registry before resubmitting.')
}
