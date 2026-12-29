export type CustodyHistoryEntry = {
  type: typeof eventTypes[keyof typeof eventTypes]
  blockNumber: number
  logIndex: number
  transactionHash: string
  party?: string
  owner?: string
  custodian?: string
  outgoingCustodian?: string
  incomingCustodian?: string
  port?: { cycle: string; caseId?: string; evidence: string }
  occurredAt?: string
}

export type CustodyHistoryView = {
  equipmentId: string
  owner: string
  custodian: string
  pendingRecipient?: string
  lifecycle?: { held: boolean; retired: boolean; pickupParty?: string }
  history: CustodyHistoryEntry[]
}

const eventTypes = {
  ContainerRegistered: 'registration',
  CustodyTransferProposed: 'proposal',
  CustodyTransferAccepted: 'acceptance',
  PickupAuthorized: 'pickup-authorized',
  PickupAuthorizationRevoked: 'pickup-revoked',
  HoldPlaced: 'hold-placed',
  HoldCleared: 'hold-cleared',
  OwnershipTransferred: 'ownership-transferred',
  ContainerRetired: 'retired',
  VesselArrived: 'vessel-arrived',
  TerminalReceived: 'terminal-received',
  PortStorageRecorded: 'port-storage',
  PortInspectionPassed: 'port-inspection-passed',
  PortInspectionFailed: 'port-inspection-failed',
  PortExitAuthorized: 'port-exit-authorized',
  PortExited: 'port-exited',
  PortDeliveryConfirmed: 'port-delivered',
  PortCycleClosed: 'port-cycle-closed',
  PortIncidentReported: 'port-incident',
  PortDisputeOpened: 'port-dispute',
  PortCaseQualified: 'port-case-qualified',
  PortCaseUpheld: 'port-case-upheld',
  PortCaseDismissed: 'port-case-dismissed',
} as const

const addressPattern = /^0x[\da-f]{40}$/i
const equipmentIdPattern = /^0x[\da-f]{64}$/i
const transactionHashPattern = /^0x[\da-f]{64}$/i

/** Validates and maps the finalized API DTO into the labels used by the page. */
export function parseCustodyHistoryResponse(value: unknown, equipmentId: string): CustodyHistoryView | null {
  if (!equipmentIdPattern.test(equipmentId) || !isRecord(value) ||
    typeof value.equipmentId !== 'string' || value.equipmentId.toLowerCase() !== equipmentId.toLowerCase() ||
    typeof value.owner !== 'string' || !addressPattern.test(value.owner) ||
    typeof value.custodian !== 'string' || !addressPattern.test(value.custodian) ||
    (value.pendingRecipient !== undefined &&
      (typeof value.pendingRecipient !== 'string' || !addressPattern.test(value.pendingRecipient))) ||
    !Array.isArray(value.history)) return null

  const lifecycle = value.lifecycle
  if (lifecycle !== undefined && (!isRecord(lifecycle) || typeof lifecycle.held !== 'boolean'
    || typeof lifecycle.retired !== 'boolean' || (lifecycle.pickupParty !== undefined &&
      (typeof lifecycle.pickupParty !== 'string' || !addressPattern.test(lifecycle.pickupParty))))) return null
  const history: CustodyHistoryEntry[] = []
  for (const entry of value.history) {
    if (!isRecord(entry) || typeof entry.type !== 'string' ||
      !Object.hasOwn(eventTypes, entry.type) ||
      (entry.party !== undefined && (typeof entry.party !== 'string' || !addressPattern.test(entry.party))) ||
      !Number.isSafeInteger(entry.blockNumber) || (entry.blockNumber as number) < 0 ||
      !Number.isSafeInteger(entry.logIndex) || (entry.logIndex as number) < 0 ||
      typeof entry.transactionHash !== 'string' || !transactionHashPattern.test(entry.transactionHash)) return null
    const parties: Partial<Pick<CustodyHistoryEntry, 'owner' | 'custodian' | 'outgoingCustodian' | 'incomingCustodian'>> = {}
    for (const key of ['owner', 'custodian', 'outgoingCustodian', 'incomingCustodian'] as const) {
      const address = entry[key]
      if (address === undefined) continue
      if (typeof address !== 'string' || !addressPattern.test(address)) return null
      parties[key] = address
    }
    const port = entry.port
    if (port !== undefined && (!isRecord(port) || !positiveId(port.cycle) ||
      (port.caseId !== undefined && !positiveId(port.caseId)) ||
      typeof port.evidence !== 'string' || !equipmentIdPattern.test(port.evidence))) return null

    history.push({
      ...parties,
      type: eventTypes[entry.type as keyof typeof eventTypes],
      blockNumber: entry.blockNumber as number,
      logIndex: entry.logIndex as number,
      transactionHash: entry.transactionHash,
      ...(entry.party && { party: entry.party }),
      ...(port && { port: port as CustodyHistoryEntry['port'] }),
    })
  }

  return {
    equipmentId: value.equipmentId,
    owner: value.owner,
    custodian: value.custodian,
    ...(lifecycle && { lifecycle: lifecycle as CustodyHistoryView['lifecycle'] }),
    ...(value.pendingRecipient === undefined ? {} : { pendingRecipient: value.pendingRecipient }),
    history,
  }
}

function positiveId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
}

export function latestPortMilestone(history: CustodyHistoryEntry[]) {
  return orderedCustodyHistory(history).reverse().find(event => event.port && !event.port.caseId)
}

export function orderedCustodyHistory(history: CustodyHistoryEntry[]): CustodyHistoryEntry[] {
  return [...history].sort((left, right) =>
    left.blockNumber - right.blockNumber || left.logIndex - right.logIndex,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
