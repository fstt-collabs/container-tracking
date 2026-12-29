# Container Tracking

Portline tracks reusable shipping containers across trips. See [Project scope](docs/scope.md) for the workflows and the division between the contract and off-chain data.

## Demonstrate Portline

For a hands-on demo, start the apps **before** showing your screen. With Docker Compose, Node 26 and `just`, run from the repository root:

```sh
git submodule update --init
just demo
```

Open the two printed dashboards in your own browser. Sign in at North Depot as `gate-clerk` and at Intermodal Carrier as `admin`. All seeded presentation accounts use `password123`. Keep this disposable environment on loopback. Leave the terminal running in the background. **`just accounts`** shows the URLs and logins. The [employee walkthrough](docs/demonstration.md#hands-on-employee-workflow) uses only these two tabs. To resolve a port dispute, sign in at North Depot as `adjudicator`; no browser extension is needed. Ctrl+C removes the disposable environment and its temporary account file.

`just demo` uses four standalone signing processes. `just demo-sim` prepares the same data with a simulator in each API. Both use a local Anvil chain. `just up` remains the persistent development stack. `just results` shows saved measurements offline.

See [demo paths and evaluation commands](docs/demonstration.md) and [component, sequence and deployment diagrams](docs/architecture.md).

## Run the stack

Docker with Compose is required. `just` is optional; Go, Node, and Foundry run inside Docker.

```sh
docker compose up -d --wait
# Or: just up
```

Open [localhost:5173](http://localhost:5173). The footer shows connection status. The same status is available at `/api/health` through Vite's proxy. Anvil RPC is available at `http://127.0.0.1:8545`; both published ports bind to loopback.

Copy `.env.example` to `.env` only if you need to change a port or match your Linux user's UID and GID. Set `HOST_UID` and `HOST_GID` to the output of `id -u` and `id -g` before the first start if they differ from the defaults.

Go and Vite reload source edits. If the npm manifest or lockfile changes, restart `web` so it reinstalls dependencies. Anvil saves the development chain in the `chain-state` volume. Its funded accounts are for local development only.

PostgreSQL 19 uses the `postgres-19-data` volume, which survives `just down`. Older PostgreSQL 18 data stays in its original `postgres-data` volume. Use a logical backup and restore to move any data you need from the old volume.

The development credentials are set in `compose.yaml`, and the database port is only available inside Compose. Open a SQL shell with `docker compose exec db psql -U container_tracking -d container_tracking`.

## Open the workspace

Initialize the pinned OpenZeppelin dependency before building, deploying, or testing the contracts:

```sh
git submodule update --init
```

Use **Reopen in Container** in VS Code, or start a shell:

```sh
just shell
# Or:
docker compose up -d --wait chain db api web dev
docker compose exec dev bash
```

The Ubuntu workspace has Go, Node/npm, Foundry, Git, and `just`. Run these commands from `/workspace`:

```sh
cast chain-id
forge build --root contracts
go -C apps/api test ./...
CGO_ENABLED=1 go -C apps/api test -race ./...
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
```

The Compose recipes, such as `just up` and `just check`, run on the host.

## Register a container

1. In the dev shell, deploy the contract to Anvil. Enter a funded local Anvil account's private key when Foundry prompts:

   ```sh
   forge create --root contracts --rpc-url "$ETH_RPC_URL" --broadcast --interactive \
     src/ContainerRegistry.sol:ContainerRegistry
   ```

2. Set `CONTAINER_REGISTRY_ADDRESS` in the host `.env` to the `Deployed to` address, then run `docker compose up -d --wait api` from the host. Redeploy and update this address after an Anvil reset if the address changes.
3. In the dev shell, set `registry`, `owner`, and `custodian` to the corresponding addresses, then submit a registration using the same signing account as for deployment:

   ```sh
   equipment_id=$(cast format-bytes32-string 'MSCU1234567')
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'register(bytes32,address,address)' "$equipment_id" "$owner" "$custodian"
   ```

4. Check that `finalized.height` reaches the registration receipt's block number. The simulator votes automatically by default:

   ```sh
   curl -fsS http://localhost:5173/api/finality
   ```

5. Click **Refresh registrations** in the web app. `/api/containers` serves the configured registry's PostgreSQL projection through the current finalized block.

Registration also mints the container NFT to its owner. See [Logistics tokens](docs/logistics-tokens.md) for NFT ownership, logistics credits, and deployment on an existing local stack.

## Read one container

`GET /api/containers/{equipmentId}` returns one container from the same finalized PostgreSQL projection used by the list route. The response includes its equipment ID, owner, current custodian, an optional `pendingRecipient`, and the complete ordered finalized event history. Each history entry contains the contract event `type`, `blockNumber`, `logIndex`, and `transactionHash`. Unknown or malformed IDs return `404`; projection or RPC failures return `503`.

```json
{
  "equipmentId": "0x...",
  "owner": "0x...",
  "custodian": "0x...",
  "pendingRecipient": "0x...",
  "history": [
    {"type": "ContainerRegistered", "blockNumber": 42, "logIndex": 3, "transactionHash": "0x..."}
  ]
}
```

To inspect custody changes, submit a proposal from the current custodian and an acceptance from the pending recipient using the contract's `proposeCustodyTransfer(bytes32,address)` and `acceptCustodyTransfer(bytes32)` functions. The detail response shows a finalized proposal as `pendingRecipient`; after acceptance is finalized, it shows the new custodian and both events.

See the [Backend API](docs/backend-api.md) for wallet transaction preparation and operational records, and [Local consensus and contract execution](docs/consensus.md) for simulator controls and verification.

## Check and stop

`just check` runs the Go checks, type-checks and builds the web app, and confirms that a request through Vite and Go reaches Anvil and PostgreSQL. Use `just logs` to follow service logs and `just down` to stop the stack. Without `just`, stop it with `docker compose --profile dev down`.

To run the registration integration test against Compose PostgreSQL, run:

```sh
docker compose exec -T api sh -c 'REGISTRATION_TEST_DATABASE_URL="$DATABASE_URL" go test ./integration'
```

The test uses a temporary PostgreSQL schema and a controlled JSON-RPC server.

## Frontend routes

The React Router SPA uses shadcn/ui and Tailwind CSS. `/` opens the registry when it has registrations. With an empty or unavailable registry, it shows a read-only [sample journey](http://localhost:5173/?example=1). Journeys show named facilities and recorded gate reports. Sample entries never enter the registry or search results.

Open [Containers](http://localhost:5173/containers) to register, search or inspect a real container. **Register container** and **Wallet actions** require an injected browser wallet connected to the local Anvil network (chain 31337). Use the deployer for registration. Review the request in your wallet, then wait for the matching finalized event.

The timeline covers all trips. Use **Demo access** to include operational reports and enable role-specific reporting. Set `DEMO_SEAPORT_TOKEN` in addition to the five [pilot tokens](docs/movement-api.md) for the Sea Terminal. The selected trip controls the journey overview and reporting forms. Expand timeline entries to inspect sources, corrections and transactions. The app orders reports by occurrence time in UTC and groups undated chain entries by finalized block and log index. Shared links require the recipient's own credentials; exported JSON includes the loaded history and revisions, so keep it private.

For separate organization logins and signed gate reports that can be exchanged between instances, run the [multi-organization demo](docs/multi-organization-demo.md).

Run the frontend by itself from the repository root with:

```sh
npm --prefix apps/web ci
npm --prefix apps/web run dev
```

When the API runs outside Compose, set `VITE_API_PROXY_TARGET` to its reachable URL (for example `http://localhost:8080`). For the full stack, use `docker compose up -d --wait`; Vite serves the framework routes at `http://localhost:5173`. Run `npm --prefix apps/web run build` to create the production SPA in `apps/web/build/client`. A production static host must serve `index.html` as the fallback for document routes, including `/containers` and `/containers/:equipmentId`, so direct visits and refreshes load the SPA. Configure `/api` to reach the Go API separately because Vite's development proxy is not included in the static build.

See the [custody handover walkthrough](docs/custody-handover-demo.md) to follow a container from registration through finalized acceptance.

## Local road movement demo

Use the [end-to-end verification](docs/depot-to-terminal-e2e.md) to run the browser walkthrough on an isolated local stack and compare the resulting trip with finalized custody.

Follow the [container history walkthrough](docs/container-history-demo.md) to search by number, select a trip, report both gates and inspect corrections in the web app.

Use the [movement API walkthrough](docs/movement-api.md#run-the-local-demo) to enable the five local identities, plan a road leg for a registered container and verify a late gate-in and its correction. Demo routes are disabled by default.

## Port workflow and validator showcase

Use the [port workflow walkthrough](docs/port-workflows.md) for vessel arrival through empty return, charges, and disputes. It also describes two opt-in demonstrations: an isolated Anvil/PostgreSQL port run and a whole-network simulator showcase for mode changes, validator faults, reputation, and quarantine. Neither run shares the general development chain or database.
