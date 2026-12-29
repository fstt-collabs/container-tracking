# Local consensus simulation and contract execution

In the local Compose demos, Anvil executes the Solidity contract and the Go simulator models an entire network of port validators. For an organization running its own validator, use [the standalone validator and signed-certificate feed](validator.md).

## What each component does

| Component | Responsibility |
| --- | --- |
| **Anvil** | Runs the Solidity contract, executes signed transactions, produces blocks, and exposes receipts and events. It is the source of truth for contract execution. |
| **Go consensus simulator** | Runs multiple virtual validators in one process. Each validator has its own state and exchanges votes with the others. The custom protocol determines when a block is finalized in the simulation. |
| **Go API and indexer** | Read Anvil blocks and contract events and expose the app’s finalized view using the simulator’s decisions. |

A validator represents a node operated by a port authority. Validators vote on blocks. Users from ports, terminals, carriers, and depots can sign logistics actions with their wallets, and the contract checks their authority. These are separate roles: a validator vote cannot substitute for a required custody or hold approval.

## Contract execution and simulated finality

Anvil executes wallet-signed transactions independently of the simulator. A successful handover changes custody on Anvil immediately, but the app keeps showing the previous custodian until the simulator finalizes the block. A stalled simulator does not stop Anvil from producing blocks or undo its transactions.

## Simulator behavior

Each port name represents one institution and one validator in the simulator. Validators can vote once per round for a proposal that extends the last finalized block. Adaptive proposals bind the Anvil block, round, registry, mode, proposer, and any requested membership change. Votes for distinct proposals do not combine. The simulator applies approved membership changes after finalization.

When a registry address is configured, Go fetches registry logs for the candidate's exact block hash and applies the strongest matching mode for the block:

| Mode | Evidence in the candidate | Required votes |
| --- | --- | --- |
| **Routine** | Registration, vessel arrival, storage, empty blocks, and other blocks without a stronger registry event | More than half the eligible weight. Each eligible port has weight `1 + floor(reputation / 20)`. Automatic mode selects an online eligible proposer with a weighted draw seeded by the finalized hash and round. |
| **Transfer** | Custody proposals and acceptances, pickup authorizations, ownership changes, terminal receipt, passed inspections, delivery, and closure | At least `ceil(2N/3)` distinct eligible ports, with a minimum of two. The current and incoming custodians still authorize the handover separately through the contract. |
| **Critical** | Hold placement or clearance, retirement, failed inspections, port-exit authorizations and exits, incident/dispute actions, conflicting recipients in one block, and validator membership changes | The greater of `floor(2N/3) + 1` and `ceil(4N/5)` distinct eligible ports, with a minimum of two. |

`N` includes offline members and excludes ports in quarantine. With the default three ports, Transfer needs two and Critical needs all three. A failed or inconsistent log lookup pauses finality rather than falling back to Routine. The no-registry configuration and historical certificates retain the original strict two-thirds policy. The [separate network showcase](port-workflows.md#whole-network-simulation-showcase) runs controlled fault scenarios without changing the development setup.

### Reputation and quarantine

Each port starts at 80 out of 100. The composite score weights reliability (25%), punctuality (20%), document compliance (20%), incident/behavior history (25%), and availability (10%). A good finding adds 2 to its criterion, a poor one subtracts 15, and severe behavior subtracts 50 and excludes the port for the next two finalized heights. Findings apply after a block finalizes, so vote weights and eligibility stay fixed while voting. The worst finding per criterion and port is kept across round retries. Removing and readmitting a port under the same ID preserves its reputation and quarantine history.

The normal driver captures availability; the simulator records a severe finding when it rejects an attempt to vote for two proposals in one round. Experiment drivers can submit assessed reliability, timeliness, document, and incident findings through the simulator's `Observe` method. The app does not infer those criteria from employee reports or expose a public scoring endpoint. Quarantine expires after two more heights finalize, so a network with too few eligible ports to certify its next block can still stall.

All virtual validators run inside the Go API process. Each keeps its own received proposals, vote, and received votes. Casting a vote does not make it visible to other validators. Finality requires one validator to receive a quorum of matching votes; the certificate names that validator as its `observer`. The simulator then applies the decision to the whole simulation at once. Votes are not signed or exchanged between organizations' app instances. This models BFT-style quorums inside one simulation; it is not a distributed BFT protocol.

The API's normal round driver delivers proposals and votes immediately to online validators. Simulator tests can schedule individual deliveries deterministically to model delays and partitions. If votes split, a quorum can acknowledge a timeout to advance the round at the same height. The simulator discards abandoned votes and rejects late votes from the old round. Without a quorum, the round stays paused.

Round changes assume synchronized state inside the Go process: the simulator knows whether the old round already finalized before it accepts a timeout. This is not a network-level view-change protocol. Independent nodes would need authenticated messages and a way to reconcile what each node observed before changing rounds.

PostgreSQL keeps a certificate for each finalized block, keyed by genesis hash and height. The API replays certificates on startup to restore finality, membership, reputation, and quarantine. Live online/offline status, pending findings, in-flight votes, and unfinished rounds reset on restart. If Anvil rolls back a previously finalized block, the API discards certificates after the last matching block and rebuilds the contract projection. A change of genesis starts a separate journal. Keep the original seed set for an existing journal. The default is `north-port,south-port,west-port`; set `CONSENSUS_SEED_PORTS` in the API environment to override it for a new chain.

`GET /api/finality` shows the last certificate's actual policy and the current per-port reputation. Its top-level `quorum` remains the original membership threshold for older clients. `GET /api/chain/verification` replays the journal and compares certified headers and adaptive classifications with Anvil. The simulator trusts Anvil to execute the EVM and supply block headers and logs; it does not re-execute transactions or produce Ethereum finality proofs.

## Run the simulator

The worker polls Anvil and delivers votes from online validators by default. If you want to manually step through rounds or propose a membership change, set `CONSENSUS_MODE=manual` in the host `.env` and run `docker compose up -d --wait api` first. Then use the loopback Vite proxy:

```sh
curl -fsS http://localhost:5173/api/finality
curl -fsS http://localhost:5173/api/finality/round \
  -H 'Content-Type: application/json' -d '{"proposer":"north-port"}'
```

Each round processes the next Anvil block. Mine a block or send a transaction first if the response is `no_candidate`. To attach a membership change to the next round, send `"change":{"port":"east-port"}` alongside `proposer`; send `"remove":true` inside `change` to remove a validator. To simulate an outage or recovery, POST `{"port":"south-port","online":false}` (or `true`) to `/api/finality/availability`.

To acknowledge a timeout, POST `{"height":1,"round":0,"ports":["north-port","south-port","west-port"]}` to `/api/finality/advance-round`. Use the next block height and current round from the finality status, then submit the next proposal through `/api/finality/round`.

See [Register a container](../README.md#register-a-container) for the end-to-end walkthrough.
