# Portline technical architecture

## Components

```mermaid
flowchart LR
  subgraph Host["One organization"]
    UI["React tracking, dashboard and forms"]
    API["Go HTTP API"]
    Identity["Local accounts, sessions and roles"]
    Operations["Movements, reports and corrections"]
    Index["Finalized registry projection"]
    Verify["Certificate verification / replay"]
    DB[("Private PostgreSQL")]
    UI --> API
    API --> Identity --> DB
    API --> Operations --> DB
    API --> Index --> DB
    Verify --> Index
  end
  Files["Local evidence files"] -->|SHA-256 in browser| UI
  UI -->|unsigned calldata| Wallet["EVM wallet"]
  Wallet -->|signed transaction| RPC["EVM RPC"]
  RPC --> Registry["ContainerRegistry: ERC-721, custody and PortOperations"]
  RPC --> Credits["LogisticsCredits: ERC-20 and rights"]
  API -->|headers, logs, finalized reads| RPC
  UI -->|signed gate package| Peer["Partner import UI"]
  Validators["Validator network"] -->|certificates| Verify
  Validators -->|classify registry logs| RPC
  Simulator["Local simulator and journal"] -->|alternative local path| Verify
```

The API prepares registry calls. The browser encodes credit calls and reads credit balances from its wallet at the execution head. Credit rights and local employee permissions have separate authorities. The simulator stores observations in certificates; the standalone validators use a fixed roster and signed votes. See [policy](consensus.md) and [validator configuration](validator.md).

## Sequence: custody and a disputed release

```mermaid
sequenceDiagram
  participant T as Terminal
  participant C as Carrier
  participant R as Recipient
  participant A as Independent authority
  participant E as Registry on EVM
  participant V as Validators
  participant P as Organization API
  participant D as Local PostgreSQL
  A->>E: Authorize carrier and release digest after inspection
  T->>E: Propose custody to carrier
  C->>E: Accept proposed custody
  V->>E: Read canonical blocks and registry logs
  V-->>P: Critical certificate for clearance, Transfer for handovers
  P->>D: Verify and project finalized events
  R->>E: Open dispute with evidence hash
  V->>E: Classify dispute log
  V-->>P: Critical certificate
  P->>D: Project open case
  C->>E: Attempt exit
  E-->>C: PortBlocked
  A->>E: Qualify with severity and assessment
  A->>E: Resolve with signed decision
  C->>E: Submit original release digest
  E->>E: Check custody, clearance, holds, cases and evidence
  V->>E: Read decision and exit logs
  V-->>P: Critical certificates
  P->>D: Update verified history
  R->>E: Confirm delivery
  C->>E: Propose return to terminal
  T->>E: Accept custody and confirm empty return
  V-->>P: Transfer certificates after log checks
  P->>D: Project closure
  P->>E: Read fees and cycle at finalized hash
```

Each write is a separate transaction. Validators certify execution blocks, using the strongest policy in each block. A reverted attempt has no successful registry event. A missing certificate can delay the organization's view after EVM execution.

## Deployment

```mermaid
flowchart TB
  subgraph Depot["Depot host"]
    W1["Web + same-origin API proxy"] --> A1["Depot API"] --> DB1[("Depot DB")]
  end
  subgraph Carrier["Carrier host"]
    W2["Web + same-origin API proxy"] --> A2["Carrier API"] --> DB2[("Carrier DB")]
  end
  subgraph Network["Standalone validator processes"]
    V1["North + local vote lock"] <--> V2["South + local vote lock"]
    V2 <--> V3["East + local vote lock"]
    V3 <--> V1
    V4["West + local vote lock"] <--> V1
    V4 <--> V2
    V4 <--> V3
  end
  A1 -->|certificate feed| V1
  A2 -->|certificate feed| V2
  A1 & A2 & V1 & V2 & V3 & V4 --> E["Shared EVM RPC and contracts"]
  W1 <-->|manual signed package exchange| W2
```

This is the `just demo` topology on one host. Each organization holds its own employee database and report signing key. Both APIs agree on the organization directory, registry, chain and validator configuration. They follow different validator feeds. The validator keys are distinct from the report keys and the EVM wallets. `just demo-sim` keeps both web/API/database stacks and Anvil, with an in-process simulator in each API in place of the four standalone processes. The optional guided port demo uses one stack and temporary wallets.
