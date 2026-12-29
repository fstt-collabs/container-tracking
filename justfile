default:
    @just --list

# Start two seeded organizations and four independent signing validators
demo:
    @node apps/web/e2e/organizations.mjs --present

# Same employee scenario with a local simulator in each API
demo-sim:
    @node apps/web/e2e/organizations.mjs --present --sim

# Show dashboard links, usernames, temporary passwords and employee actions
accounts:
    @node apps/web/demo/accounts.ts

# Compare both organizations' live finalized blocks and votes
network:
    @node apps/web/demo/network.ts

# Show saved load, fault, latency and reputation measurements offline
results:
    @node apps/web/demo/results.ts

# Run the fault and membership scenarios now and summarize the outcomes
simulate:
    @node apps/web/demo/results.ts --live

# Optional guided Chromium journey with disposable wallets
walkthrough:
    @npm --prefix apps/web run demo:port

# Repeat all consensus measurements (machine-readable output)
evaluate:
    @docker compose run --rm --no-deps -T api go run ./cmd/portline-sim --evaluate

# Repeat arrival bursts on a disposable EVM chain
arrivals:
    @npm --prefix apps/web run evaluate:load

# Rehearse the browser workflows before the demonstration
rehearse:
    @npm --prefix apps/web run test:organizations
    @npm --prefix apps/web run test:walkthrough
    @npm --prefix apps/web run test:e2e

up:
    docker compose up -d --wait chain db api web

down:
    docker compose --profile dev down

logs *services:
    docker compose --profile dev logs -f {{services}}

shell:
    docker compose up -d --wait chain db api web dev
    docker compose exec dev bash

check: up
    docker compose exec -T api go test ./...
    docker compose exec -T web npm run typecheck
    docker compose exec -T web npm run build
    docker compose exec -T web node -e "fetch('http://127.0.0.1:5173/api/health').then(async response => { const health = await response.json(); if (!response.ok || health.chainId !== 31337 || health.database !== 'ok') throw new Error(JSON.stringify(health)); console.log(health) })"
