# Container Tracking

Local development scaffold for tracking reusable logistics containers across their full life cycle. See [Project scope](docs/scope.md) for the workflows and the division between the contract and off-chain data.

## Run the stack

Docker with Compose is required. `just` is optional; Go, Node, and Foundry run inside Docker.

```sh
docker compose up -d --wait
# Or: just up
```

Open [localhost:5173](http://localhost:5173). The app should show `Connected to chain 31337 and PostgreSQL`. The same status is available at `/api/health` through Vite's proxy. Anvil RPC is available at `http://127.0.0.1:8545`; both published ports bind to loopback.

Copy `.env.example` to `.env` only if you need to change a port or match your Linux user's UID and GID. Set `HOST_UID` and `HOST_GID` to the output of `id -u` and `id -g` before the first start if they differ from the defaults.

Go and Vite reload source edits. If the npm manifest or lockfile changes, restart `web` so it reinstalls dependencies. Anvil state is disposable and resets when the node restarts. Its funded accounts are for local development only.

PostgreSQL 19 uses the `postgres-19-data` volume, which survives `just down`. Older PostgreSQL 18 data stays in its original `postgres-data` volume. Use a logical backup and restore to move any data you need from the old volume.

The development credentials are set in `compose.yaml`, and the database port is only available inside Compose. Open a SQL shell with `docker compose exec db psql -U container_tracking -d container_tracking`.

## Open the workspace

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

4. From the host, submit one round per Anvil block until `finalized.height` reaches the registration receipt's block number:

   ```sh
   curl -fsS http://localhost:5173/api/finality/round \
     -H 'Content-Type: application/json' -d '{"proposer":"north-port"}'
   ```

5. Click **Refresh registrations** in the web app. `/api/containers` rebuilds the configured registry's PostgreSQL projection through the current finalized block and returns the indexed registrations. This local implementation rebuilds on read so a simulator or Anvil reset drops rows that are no longer finalized.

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

To inspect custody changes, submit a proposal from the current custodian and an acceptance from the pending recipient using the contract's `proposeCustodyTransfer(bytes32,address)` and `acceptCustodyTransfer(bytes32)` functions. Advance `/api/finality/round` through each transaction block, then request the equipment ID returned by `/api/containers`. The detail response shows a finalized proposal as `pendingRecipient` while the current custodian remains unchanged; after acceptance is finalized, the custodian changes and both events appear in history.

See [Local consensus and contract execution](docs/consensus.md) for simulator commands and how they affect the finalized view.

## Check and stop

`just check` runs the Go checks, type-checks and builds the web app, and confirms that a request through Vite and Go reaches Anvil and PostgreSQL. Use `just logs` to follow service logs and `just down` to stop the stack. Without `just`, stop it with `docker compose --profile dev down`.

To run the registration integration test against Compose PostgreSQL, run:

```sh
docker compose exec -T api sh -c 'REGISTRATION_TEST_DATABASE_URL="$DATABASE_URL" go test ./integration'
```

The test uses a temporary PostgreSQL schema and a controlled JSON-RPC server.

## Frontend routes

The frontend uses React Router in framework mode with SPA rendering. Route definitions live in `apps/web/app/routes.ts`; the root layout and shared service status live in `apps/web/app/root.tsx`. The `/` route redirects to `/containers`, whose route module renders the existing finalized registration screen. The Go API remains available through Vite's `/api` proxy.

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
