# Local consensus and contract execution

Anvil runs the Solidity contract locally. The Go simulator decides which Anvil blocks the app treats as final.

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

The local simulator identifies validators by port name. It does not use validator keys or signed votes.

The simulator records explicit proposals and votes. Each active validator can vote once per round for a proposal that extends the last finalized block. A proposal binds the Anvil block to its round and optional membership change, so votes for different rounds or changes do not combine. More than two thirds of the active set must vote for the same proposal. The simulator records the finalizing quorum and applies an approved membership change starting with the next block.

All virtual validators run inside the Go API process, with no per-validator containers. Each keeps its own received proposals, vote, and received votes. Casting a vote does not make it visible to other validators. Finality requires one validator to receive a quorum of matching votes; the certificate names that validator as its `observer`. The simulator then applies the decision to the whole simulation at once.

The API's normal round driver delivers proposals and votes immediately to online validators. Simulator tests can schedule individual deliveries deterministically to model delays and partitions. If votes split, a quorum can acknowledge a timeout to advance the round at the same height. The simulator discards abandoned votes and rejects late votes from the old round. Without a quorum, the round stays paused.

Round changes assume synchronized state inside the Go process: the simulator knows whether the old round already finalized before it accepts a timeout. This is not a network-level view-change protocol. Independent nodes would need authenticated messages and a way to reconcile what each node observed before changing rounds.

The API keeps simulation state in memory. An API restart or a detected Anvil history reset starts again from the seed set. Set `CONSENSUS_SEED_PORTS` in the API environment to override the default `north-port,south-port,west-port`. No UI or database migration is needed.

## Run the simulator

With the local stack running, use the existing loopback Vite proxy:

```sh
curl -fsS http://localhost:5173/api/finality
curl -fsS http://localhost:5173/api/finality/round \
  -H 'Content-Type: application/json' -d '{"proposer":"north-port"}'
```

Each round processes the next Anvil block. Mine a block or send a transaction first if the response is `no_candidate`. To attach a membership change to the next round, send `"change":{"port":"east-port"}` alongside `proposer`; send `"remove":true` inside `change` to remove a validator. To simulate an outage or recovery, POST `{"port":"south-port","online":false}` (or `true`) to `/api/finality/availability`.

To acknowledge a timeout, POST `{"height":1,"round":0,"ports":["north-port","south-port","west-port"]}` to `/api/finality/advance-round`. Use the next block height and current round from the finality status, then submit the next proposal through `/api/finality/round`.

See [Register a container](../README.md#register-a-container) for the end-to-end walkthrough.
