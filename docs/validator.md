# Standalone port validator

The local simulator models a set of organizations. A standalone `portline-validator` process represents **one** of those organizations. It reads the next block and registry events from its execution RPC, signs one vote per height, fetches signed votes from its peers, and stores the certificate when the configured quorum agrees. It serves read-only HTTP endpoints for votes, certificates, and status. Each organization still runs its own Portline app and manages its workers locally.

Validators participate using one allowlisted public key per organization. A vote binds the validator identity, network, exact block, and mode. An incompatible program can participate only if its votes satisfy the same validation rules. An invalid signature or vote for a different candidate is ignored. Enough missing votes stall finality.

## Build and run locally

With Go installed, build from the repository root:

```sh
go -C apps/api build -o /tmp/portline-validator ./cmd/portline-validator
```

Start Anvil and deploy `ContainerRegistry` as in the [README](../README.md#register-a-container). Read the full genesis hash with `cast block 0 --field hash --rpc-url http://127.0.0.1:8545`. Use the same genesis hash and registry address for every member.

Each organization generates a key in its own private directory. The command prints the public key to share and saves the private seed to the requested file:

```sh
/tmp/portline-validator keygen -out /path/to/north-port.seed
```

Create one `validator.json` per instance. In this localhost example, each process uses its own `name`, `listen`, `keyFile`, and `stateDir`. The `genesis`, `registry`, and member public keys must match across instances. Peer URLs can differ to suit each organization's routing.

```json
{
  "name": "north-port",
  "listen": "127.0.0.1:8091",
  "rpcURL": "http://127.0.0.1:8545",
  "keyFile": "/path/to/north-port.seed",
  "stateDir": "/path/to/north-port-state",
  "genesis": "0x<genesis block hash>",
  "registry": "0x<deployed registry address>",
  "members": {
    "north-port": { "publicKey": "<north public key>", "url": "http://127.0.0.1:8091" },
    "south-port": { "publicKey": "<south public key>", "url": "http://127.0.0.1:8092" },
    "west-port": { "publicKey": "<west public key>", "url": "http://127.0.0.1:8093" }
  }
}
```

Run each process with `/tmp/portline-validator run -config /path/to/validator.json`. Inspect progress with `curl -fsS http://127.0.0.1:8091/status` and a certificate with `curl -fsS http://127.0.0.1:8091/certificates/1`. Keep a separate durable, local state directory per validator; it records the vote lock before the program announces a vote. Keep the signing key separate from the app and its employee and report keys.

## Use an existing EVM network

Set `rpcURL` to your organization's execution RPC, `genesis` to that chain's block-zero hash, and `registry` to the address of the Portline registry on that chain. Peer `url` entries are the validators' own HTTP or HTTPS endpoints, separate from the execution RPC. Anvil is only used by the local example. The execution RPC must support `eth_getBlockByNumber` and `eth_getLogs` filtered by `blockHash`.

For a chain with existing history, use a trusted checkpoint so the validators start at the following height instead of certifying from genesis. If the Portline app will build the container history from the certificate feed, choose a checkpoint **before the first registry event**. For a chain that exposes native finality through the `finalized` block tag, enable `requireFinalized` so Portline waits for the execution chain before voting. Set `chainId` to verify `eth_chainId` at startup.

These optional fields belong in both the validator and app network configurations. All organizations must agree on their values because they are bound to the signed network identity:

```json
{
  "chainId": 84532,
  "checkpoint": { "height": 123456, "hash": "0x<full canonical block hash>" },
  "requireFinalized": true
}
```

Changing the network configuration starts a new signing domain and requires a separate state directory. Portline certificates provide finality for the logistics application. The execution network still runs its own consensus, and its validators are separate from Portline's validators.

## Point an organization app at the network

Set these variables on that organization's **Go API process**:

| Variable | Value |
| --- | --- |
| `FINALITY_VALIDATOR_URL` | URL of the organization's validator's HTTP API. |
| `FINALITY_NETWORK_CONFIG` | Path to a JSON file with the public `genesis`, `registry`, and `members` fields above. The Go API does not need a signing key or validator state directory. |
| `CHAIN_RPC_URL` | The API's execution-chain RPC. |
| `CONTAINER_REGISTRY_ADDRESS` | The same registry address configured in the network. |

With both finality variables set, the API verifies each certificate against the public keys and rechecks the block and event policy against its execution RPC before updating the finalized container view. Its simulation controls are disabled. `just demo` configures this connection for two organizations and four local validator containers. `just demo-sim` runs the same business scenario with simulated finality. Browser wallets check the chain ID served by the organization's API.

## Prototype boundaries

The executable shares registry event classification with the simulator. Its live membership is fixed, and it uses authenticated vote counts rather than unsigned simulator reputation findings. Routine and Transfer require **strictly more than two thirds of all members**; Critical also requires **at least four fifths**. With a three-member network, all three modes require all three votes. Use at least four to demonstrate a stronger Critical threshold.

The program implements one durable vote per height, with no distributed view-change protocol. A minority of conflicting locks can be overtaken by a valid quorum; a split without a quorum can stall. EVM execution remains with the configured RPC, and validators stop advancing if that chain rolls back their certified tip. Use the simulator for controlled reputation, membership, delay, and fault experiments.
