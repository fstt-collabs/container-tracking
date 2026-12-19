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
npm --prefix apps/web run build -- --outDir /tmp/container-tracking-dist --emptyOutDir
```

The Compose recipes, such as `just up` and `just check`, run on the host.

## Check and stop

`just check` runs the Go checks, builds the web app, and confirms that a request through Vite and Go reaches Anvil and PostgreSQL. Use `just logs` to follow service logs and `just down` to stop the stack. Without `just`, stop it with `docker compose --profile dev down`.
