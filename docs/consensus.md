# Local consensus and contract execution

The development app will use a custom consensus mechanism implemented as a Go simulation. Anvil runs Solidity; the simulation decides which Anvil blocks the app treats as final. The entire setup runs locally.

## What each component does

| Component | Responsibility |
| --- | --- |
| **Anvil** | Runs the Solidity contract, executes signed transactions, produces blocks, and exposes receipts and events. It is the source of truth for contract execution. |
| **Go consensus simulator** | Runs multiple virtual validators in one process. Each validator has its own state and exchanges votes with the others. The custom protocol determines when a block is finalized in the simulation. |
| **Go API and indexer** | Read Anvil blocks and contract events and expose the app’s finalized view using the simulator’s decisions. |

A validator represents a node operated by a port authority. Validators vote on blocks. Users from ports, terminals, carriers, and depots can sign logistics actions with their wallets, and the contract checks their authority. These are separate roles: a validator vote cannot substitute for a required custody or hold approval.

## Validator membership in a future consortium

Anyone can run the node software and verify blocks, but only admitted port authorities can vote. Nodes count votes only from public keys in the active validator set. In a real consortium, a port authority's identity would be verified off-chain before its key is proposed for admission.

The simulation starts with a configurable list of seed ports and their validator public keys. All nodes start from the same list. Seed ports bootstrap the network; the active set can change while the simulation runs.

1. An active validator proposes adding a port's validator key or removing an existing one.
2. The current validator set votes on the membership change under the protocol's approval rule. A proposed key cannot vote on its own admission.
3. Once the change is finalized, every node applies it at the same protocol-defined block boundary. The previous set governs blocks before that boundary; the updated set governs blocks from that boundary onward.

The protocol design will define the approval threshold and what happens if too few validators remain online to approve a change.

## Target workflow for finalized container history

1. A user signs a transaction, such as accepting custody, and submits it to Anvil.
2. Anvil executes the contract. A successful transaction changes contract state and emits events; a rejected action does not change custody.
3. Go reads the resulting block and passes it to the virtual validators. They vote under the custom consensus rules.
4. Until the block is finalized in the simulation, the API reports a successful transaction as **pending simulated finality**. The finalized view only includes contract events through the last simulator-finalized block.

If the simulator cannot reach agreement, Anvil’s state is unaffected. For example, Anvil may already show the incoming custodian while the app’s finalized view still shows the previous custodian. The simulator controls what the app treats as final; it does not control which blocks Anvil produces or undo transactions.

## Simulation scope

Run a configurable number of virtual validators in one Go process. The simulation should be able to take validators offline, bring them back, and exercise changes to the validator set. The protocol design will specify who can propose and vote, when membership changes take effect, and what counts as sufficient agreement to finalize a block.

This setup demonstrates the consensus rules locally. It does not claim decentralized chain operation: Anvil is a single development node, and the virtual validators share one process.

## Preliminary implementation

The local simulator identifies validators by port name. It does not use validator keys or signed votes. Anvil still executes wallet-signed transactions independently of the simulator.

The simulator records explicit proposals and votes. Each active validator can vote once per round for a proposal that extends the last finalized block. A proposal binds the Anvil block to its round and optional membership change, so votes for different rounds or changes do not combine. More than two thirds of the active set must vote for the same proposal. The simulator records the finalizing quorum and applies an approved membership change starting with the next block.

All virtual validators run inside the Go API process, with no per-validator containers. Each keeps its own received proposals, vote, and received votes. Casting a vote does not make it visible to other validators. Finality requires one validator to receive a quorum of matching votes; the certificate names that validator as its `observer`. The simulator then applies the decision to the whole simulation at once.

The API's normal round driver delivers proposals and votes immediately to online validators. Simulator tests can schedule individual deliveries deterministically to model delays and partitions. If votes split, a quorum can acknowledge a timeout to advance the round at the same height. The simulator discards abandoned votes and rejects late votes from the old round. Without a quorum, the round stays paused.

Round changes assume synchronized state inside the Go process: the simulator knows whether the old round already finalized before it accepts a timeout. This is not a network-level view-change protocol. Independent nodes would need authenticated messages and a way to reconcile what each node observed before changing rounds.

The API keeps simulation state in memory. An API restart or a detected Anvil history reset starts again from the seed set. Set `CONSENSUS_SEED_PORTS` in the API environment to override the default `north-port,south-port,west-port`. No UI or database migration is needed.

With the local stack running, use the existing loopback Vite proxy:

```sh
curl -fsS http://localhost:5173/api/finality
curl -fsS http://localhost:5173/api/finality/round \
  -H 'Content-Type: application/json' -d '{"proposer":"north-port"}'
```

Each round processes the next Anvil block. Mine a block or send a transaction first if the response is `no_candidate`. To attach a membership change to the next round, send `"change":{"port":"east-port"}` alongside `proposer`; send `"remove":true` inside `change` to remove a validator. To simulate an outage or recovery, POST `{"port":"south-port","online":false}` (or `true`) to `/api/finality/availability`.

To acknowledge a timeout, POST `{"height":1,"round":0,"ports":["north-port","south-port","west-port"]}` to `/api/finality/advance-round`. Use the next block height and current round from the finality status, then submit the next proposal through `/api/finality/round`.

The `ContainerRegistry` contract emits `ContainerRegistered` when its deployer registers an asset. Deploy and call it on Anvil using Foundry, then run rounds through the API until the transaction's block is finalized. See [Register a container](../README.md#register-a-container) for the walkthrough.

## Registration projection

The web app reads `/api/containers`. The API rebuilds the configured registry's PostgreSQL projection from `ContainerRegistered` events through the last simulator-finalized block. Pending registrations are absent from the list. A refresh after a simulator reset replaces the projection with the events that are still finalized. Custody handovers, pickup authorization and holds, ownership transfer, and retirement can build on this path as the contract gains those actions.
