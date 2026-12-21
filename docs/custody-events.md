# Custody Events and Projection Interface

**Status:** Proposal for team review  
**Related issue:** #6 – Define the custody event and projection interfaces

## 1. Purpose

This document defines the proposed interface between the Solidity registry, the Go indexer, and the container detail API for custody handovers.

A custody handover does not transfer ownership. The current custodian proposes a new custodian, and the proposed recipient must accept the handover.

The indexer must process finalized events only.

## 2. Solidity interface

The registry should expose the following functions:

```solidity
function proposeCustodyTransfer(
    bytes32 equipmentId,
    address incomingCustodian
) external;

function acceptCustodyTransfer(
    bytes32 equipmentId
) external;
```

### Expected behavior

**proposeCustodyTransfer**
- Only the current custodian can propose a handover.
- The equipment must be registered.
- The incoming custodian cannot be the zero address or the current custodian.
- A new proposal can replace an existing pending proposal.
- The outgoing custodian is the current custodian.

**acceptCustodyTransfer**
- Only the pending recipient can accept.
- Acceptance updates the current custodian.
- Ownership remains unchanged.
- The pending recipient is cleared after acceptance.
- The same proposal cannot be accepted twice.

## 3. Contract state

The existing container structure contains:

```solidity
struct Container {
    address owner;
    address custodian;
}
```

Proposed extension:

```solidity
struct Container {
    address owner;
    address custodian;
    address pendingCustodian;
}
```

The public `containers(equipmentId)` getter should expose the pending custodian as well.

A zero address indicates that no handover is pending.

**Compatibility note:** Adding a field changes the return values of the existing public mapping getter. Any contract callers must use the updated ABI.

## 4. Event definitions

The registry should emit the following events:

### CustodyTransferProposed

```solidity
event CustodyTransferProposed(
    bytes32 indexed equipmentId,
    address indexed outgoingCustodian,
    address indexed incomingCustodian
);
```

Emitted when the current custodian proposes or replaces a handover.

### CustodyTransferAccepted

```solidity
event CustodyTransferAccepted(
    bytes32 indexed equipmentId,
    address indexed outgoingCustodian,
    address indexed incomingCustodian
);
```

Emitted when the proposed recipient accepts the handover.

### Indexed fields

| Event | Field | Type | Indexed |
|---|---|---|---|
| CustodyTransferProposed | equipmentId | bytes32 | Yes |
| CustodyTransferProposed | outgoingCustodian | address | Yes |
| CustodyTransferProposed | incomingCustodian | address | Yes |
| CustodyTransferAccepted | equipmentId | bytes32 | Yes |
| CustodyTransferAccepted | outgoingCustodian | address | Yes |
| CustodyTransferAccepted | incomingCustodian | address | Yes |

Both events identify the equipment, outgoing custodian, and incoming custodian.

The existing `ContainerRegistered` event must also be included in the container's history:

```solidity
event ContainerRegistered(
    bytes32 indexed equipmentId,
    address indexed owner,
    address indexed custodian
);
```

## 5. Container detail projection

The proposed detail projection should expose:

```json
{
  "equipmentId": "0x...",
  "owner": "0x...",
  "custodian": "0x...",
  "pendingCustodian": null,
  "events": []
}
```

### Projection fields

| Field | Description |
|---|---|
| equipmentId | Container identifier |
| owner | Registered owner |
| custodian | Current custodian |
| pendingCustodian | Pending recipient, or null |
| events | Ordered history of registration and custody events |

Each event entry should preserve:

- Event type.
- Event-specific fields (owner, outgoing custodian, incoming custodian, as applicable).
- Block number.
- Log index.
- Transaction hash.

Example event entry:

```json
{
  "type": "CustodyTransferProposed",
  "outgoingCustodian": "0x...",
  "incomingCustodian": "0x...",
  "blockNumber": 120,
  "logIndex": 2,
  "transactionHash": "0x..."
}
```

### Ordering and finality

- Include only events at or below the simulator-finalized block.
- Order events by block number, then log index.
- Preserve the transaction hash and log index for every event.
- Rebuilding the projection must not create duplicate history entries.
- Events that are no longer finalized after a chain or simulator reset must disappear from the rebuilt projection.
- The registered owner must remain unchanged during custody handovers.

## 6. Expected custody lifecycle

Consider a container registered to owner A, initially held by custodian A.

| Stage | Owner | Current custodian | Pending custodian |
|---|---|---|---|
| Registration | A | A | null |
| Proposal to B | A | A | B |
| Acceptance by B | A | B | null |

The corresponding event history is:

1. `ContainerRegistered`
2. `CustodyTransferProposed`
3. `CustodyTransferAccepted`

### Example timeline fixture

The following values are illustrative, not actual transaction data.

```json
{
  "equipmentId": "0x1234...",
  "owner": "0xAAAA...",
  "custodian": "0xBBBB...",
  "pendingCustodian": null,
  "events": [
    {
      "type": "ContainerRegistered",
      "owner": "0xAAAA...",
      "custodian": "0xAAAA...",
      "blockNumber": 100,
      "logIndex": 0,
      "transactionHash": "0xREG..."
    },
    {
      "type": "CustodyTransferProposed",
      "outgoingCustodian": "0xAAAA...",
      "incomingCustodian": "0xBBBB...",
      "blockNumber": 120,
      "logIndex": 2,
      "transactionHash": "0xPROP..."
    },
    {
      "type": "CustodyTransferAccepted",
      "outgoingCustodian": "0xAAAA...",
      "incomingCustodian": "0xBBBB...",
      "blockNumber": 125,
      "logIndex": 1,
      "transactionHash": "0xACCEPT..."
    }
  ]
}
```

The projection state during the proposal, before acceptance, should instead be:

```json
{
  "owner": "0xAAAA...",
  "custodian": "0xAAAA...",
  "pendingCustodian": "0xBBBB..."
}
```

## 7. API integration

The existing API exposes the finalized container registration list through:

```http
GET /api/containers
```

A container detail response should expose the projection described in section 5, including its custody history.

The exact detail endpoint path and response contract remain to be confirmed with the API owner before implementation.

## 8. Implementation boundaries

This document defines the proposed interface only.

- Solidity handover implementation and tests belong to the contract implementation task.
- Finalized event indexing and PostgreSQL projection belong to the indexing task.
- The detail API should consume the agreed projection.

The contract, indexer, and API should use the same event names, field meanings, and custody state definitions.