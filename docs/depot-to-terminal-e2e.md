# Verify the depot-to-terminal demo

Run this walkthrough from the repository root with Docker Compose and Node.js 24 or later. The first run downloads the browser, Docker images and the Solidity compiler.

```sh
git submodule update --init
npm --prefix apps/web ci
npm --prefix apps/web exec -- playwright install chromium --only-shell
npm --prefix apps/web run test:e2e
```

On a Linux host that needs Chromium system libraries, add `--with-deps` to the install command. Set `TRACEABILITY_E2E_CHANNEL` to `chrome` or `msedge` to use an installed browser instead of installing Chromium.

The runner creates a dedicated Compose project with random loopback ports, a fresh PostgreSQL volume, a disposable Anvil chain and six one-run credentials. It deploys the registry, registers MSCU1234567, transfers custody between two test accounts and advances finality through the handover. It uses the checked-in Compose settings and the web app's normal Vite proxy. Each run tears down its Compose project and test volumes.

A failing run prints the relevant service logs and the failed Playwright step. If an external termination interrupts cleanup, use the project name printed at startup. Substitute that specific `traceability-e2e-…` name for `PROJECT` below.

```sh
docker compose --env-file .env.example --project-name PROJECT down --volumes --remove-orphans --rmi local
```

## Expected results

| Step | What to see |
| --- | --- |
| Operations searches for ` mscu1234567 ` | The result and registration row lead to the same container detail. The finalized registration, custody proposal and acceptance show their block, log and transaction references. |
| Dispatch plans `DSP-023` | The North Depot → Rail Terminal route is visible. Both gate reports are pending. |
| North Depot files gate-out at 08:18 UTC+01:00 | Operations sees North Depot at 07:18 UTC and **Awaiting gate-in report**. The current location is unknown. |
| Rail Terminal files the late gate-in at 09:14 UTC+01:00 | Rail Terminal becomes the last reported checkpoint at 08:14 UTC. The report has its separate server entry time and shows `terminal-org · terminal-1`. |
| The terminal supervisor corrects the occurrence to 09:12 UTC+01:00 | The effective checkpoint shows 08:12 UTC and **Corrected**. The revision keeps the evidence reference, adds the reason and shows `terminal-org · terminal-2`. Operations and North Depot receive HTTP 403 on the correction endpoint. A later attempt against the superseded report receives HTTP 409. |
| Operations reloads the same trip URL after a newer trip is planned | Enter demo access again. The link still selects the corrected trip. The original 08:14 and corrected 08:12 gate-in are both available with their source, server entry time and evidence. The owner, current custodian and ordered chain events match the initial view. |
| Dispatch plans an empty sea leg | The Sea Terminal reporter can file gate-in and record maintenance. The Operations tab shows the milestone and details. |
| Search with `/` | A partial number finds a finalized container and Enter opens it. |
| Open the sample journey on mobile | Filter and page through events, inspect evidence and read the origin and destination without horizontal overflow. |

The scenario uses 15 December 2025 for the reported passage times. Recorded times come from the live server clock, so they vary by run. For a manual walkthrough with your own local data, use [Search and report a container trip](container-history-demo.md).

## Operator validation

Arrange a walkthrough with dispatch, the depot, the terminal and operations using a redacted example. Confirm when the equipment number is assigned and what information each gate uses to identify the correct move. Verify what each site counts as passage, the source of its timestamps and which references it can share. Ask when operations follows up on missing gate-in and whether a second terminal operator needs approval to append a correction.

Record any operator-confirmed changes and keep pending decisions in the [pilot review](depot-to-terminal-pilot-review.md#operator-validation). The automated run uses synthetic data and records technical acceptance for issue [#23](https://github.com/fstt-collabs/container-tracking/issues/23).
