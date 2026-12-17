default:
    @just --list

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
    docker compose exec -T web npm run build -- --outDir /tmp/container-tracking-dist --emptyOutDir
    docker compose exec -T web node -e "fetch('http://127.0.0.1:5173/api/health').then(async response => { const health = await response.json(); if (!response.ok || health.chainId !== 31337 || health.database !== 'ok') throw new Error(JSON.stringify(health)); console.log(health) })"
