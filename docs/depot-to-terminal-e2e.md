# Verify the depot-to-terminal demo

Run this walkthrough from the repository root with Docker Compose and Node.js 24 or later. The first run downloads the browser, Docker images and the Solidity compiler.

```sh
npm --prefix apps/web ci
npm --prefix apps/web exec -- playwright install chromium --only-shell
npm --prefix apps/web run test:e2e
```

On a Linux host that needs Chromium system libraries, add `--with-deps` to the install command. Set `TRACEABILITY_E2E_CHANNEL` to `chrome` or `msedge` to use an installed browser instead of installing Chromium.

The runner creates a dedicated Compose project with random loopback ports, a fresh PostgreSQL volume, a disposable Anvil chain and five one-run credentials. It deploys the registry, registers MSCU1234567, transfers custody between two test accounts and advances finality through the handover. It uses the checked-in Compose settings and the web app's normal Vite proxy. Each run tears down its Compose project and test volumes.

A failing run prints the relevant service logs and the failed Playwright step. If an external termination interrupts cleanup, use the project name printed at startup. Substitute that specific `traceability-e2e-…` name for `PROJECT` below.

```sh
docker compose --env-file .env.example --project-name PROJECT down --volumes --remove-orphans --rmi local
```
