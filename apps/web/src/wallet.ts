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
  vesselArrival: ['Record vessel arrival', 'Terminal wallet', 'Recipient wallet'],
  terminalReceipt: ['Confirm terminal receipt'],
  portStorage: ['Record port storage'],
  inspectionPassed: ['Mark port inspection passed'],
  inspectionFailed: ['Mark port inspection failed'],
  authorizePortExit: ['Authorize port exit', 'Carrier wallet'],
  portExit: ['Record port exit'],
  portDelivery: ['Confirm delivery'],
  emptyReturn: ['Confirm empty return and close'],
  portIncident: ['Report port incident'],
  portDispute: ['Open port dispute'],
  qualifyPortCase: ['Qualify port case'],
  upholdPortCase: ['Uphold port case'],
  dismissPortCase: ['Dismiss port case'],
} as const
export type Action = keyof typeof actions
export const portActions: ReadonlySet<Action> = new Set([
  'vesselArrival', 'terminalReceipt', 'portStorage', 'inspectionPassed', 'inspectionFailed',
  'authorizePortExit', 'portExit', 'portDelivery', 'emptyReturn', 'portIncident', 'portDispute',
  'qualifyPortCase', 'upholdPortCase', 'dismissPortCase',
])
export type Wallet = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
export async function checkChain(wallet: Wallet, signal?: AbortSignal) {
  const response = await fetch('/api/health', { signal, redirect: 'error', cache: 'no-store' })
  const chain = response.ok && (await response.json()).chainId
  if (!Number.isSafeInteger(chain) || chain <= 0) throw new Error('Cannot verify the configured chain.')
  if (Number(await wallet.request({ method: 'eth_chainId' })) !== chain) throw new Error(`Switch your wallet to chain ${chain}.`)
}
export function encodeNumber(value: string) {
  const number = value.trim().toUpperCase()
  if (!/^[A-Z]{4}\d{7}$/.test(number)) throw new Error('Use four letters followed by seven digits.')
  return '0x' + Array.from(number, char => char.charCodeAt(0).toString(16)).join('').padEnd(64, '0')
}
export async function send(wallet: Wallet | undefined, id: string, action: Action, addresses: string[], signal: AbortSignal,
  port?: { evidence: string; caseId?: string; severity?: number }) {
  if (!wallet) throw new Error('Connect a browser wallet to the configured network.')
  if (!validEquipment(id)) throw new Error('Invalid equipment ID.')
  const accounts = await wallet.request({ method: 'eth_requestAccounts' })
  if (!Array.isArray(accounts) || !accounts[0]) throw new Error('Choose a signing account.')
  const response = await fetch(`/api/containers/${id}/transaction`, {
    method: 'POST', signal, redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, addresses, ...port }),
  })
  if (!response.ok) throw new Error(response.status === 400 ? 'Check the transaction fields.' : 'Registry unavailable.')
  const tx = await response.json()
  if (!record(tx) || typeof tx.to !== 'string' || !/^0x[\da-f]{40}$/i.test(tx.to)
    || tx.value !== '0x0' || typeof tx.data !== 'string' || !/^0x[\da-f]+$/i.test(tx.data)
    || tx.data.slice(10, 74) !== id.slice(2).toLowerCase()) throw new Error('Invalid transaction response.')
  await checkChain(wallet, signal)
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
