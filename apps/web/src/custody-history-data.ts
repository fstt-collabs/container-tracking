export type CustodyHistoryEntry = {
  type: 'registration' | 'proposal' | 'acceptance'
  blockNumber: number
  logIndex: number
  transactionHash: string
}

export type CustodyHistoryView = {
  equipmentId: string
  owner: string
  custodian: string
  pendingRecipient?: string
  history: CustodyHistoryEntry[]
}

type ApiHistoryEntry = {
  type: 'ContainerRegistered' | 'CustodyTransferProposed' | 'CustodyTransferAccepted'
  blockNumber: number
  logIndex: number
  transactionHash: string
}

type ApiCustodyHistory = {
  equipmentId: string
  owner: string
  custodian: string
  pendingRecipient?: string
  history: ApiHistoryEntry[]
}

const eventTypes = {
  ContainerRegistered: 'registration',
  CustodyTransferProposed: 'proposal',
  CustodyTransferAccepted: 'acceptance',
} as const

const addressPattern = /^0x[\da-f]{40}$/i
const equipmentIdPattern = /^0x[\da-f]{64}$/i
const transactionHashPattern = /^0x[\da-f]{64}$/i

/** Validates and maps the finalized API DTO into the labels used by the page. */
export function parseCustodyHistoryResponse(value: unknown, equipmentId: string): CustodyHistoryView | null {
  if (!equipmentIdPattern.test(equipmentId) || !isRecord(value) || value.equipmentId !== equipmentId ||
    typeof value.owner !== 'string' || !addressPattern.test(value.owner) ||
    typeof value.custodian !== 'string' || !addressPattern.test(value.custodian) ||
    (value.pendingRecipient !== undefined &&
      (typeof value.pendingRecipient !== 'string' || !addressPattern.test(value.pendingRecipient))) ||
    !Array.isArray(value.history)) return null

  const history: CustodyHistoryEntry[] = []
  for (const entry of value.history) {
    if (!isRecord(entry) || typeof entry.type !== 'string' ||
      !Object.hasOwn(eventTypes, entry.type) ||
      !Number.isSafeInteger(entry.blockNumber) || (entry.blockNumber as number) < 0 ||
      !Number.isSafeInteger(entry.logIndex) || (entry.logIndex as number) < 0 ||
      typeof entry.transactionHash !== 'string' || !transactionHashPattern.test(entry.transactionHash)) return null

    history.push({
      type: eventTypes[entry.type as keyof typeof eventTypes],
      blockNumber: entry.blockNumber as number,
      logIndex: entry.logIndex as number,
      transactionHash: entry.transactionHash,
    })
  }

  return {
    equipmentId,
    owner: value.owner,
    custodian: value.custodian,
    ...(value.pendingRecipient === undefined ? {} : { pendingRecipient: value.pendingRecipient }),
    history,
  }
}

export function orderedCustodyHistory(history: CustodyHistoryEntry[]): CustodyHistoryEntry[] {
  return [...history].sort((left, right) =>
    left.blockNumber - right.blockNumber || left.logIndex - right.logIndex,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
