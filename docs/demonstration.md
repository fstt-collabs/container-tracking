# Demonstrate Portline

Run commands from the repository root after [initial setup](../README.md#demonstrate-portline). Docker downloads and cold Go builds can take a few minutes. Demo projects use random loopback ports, separate volumes and disposable Anvil accounts. Stop interactive runs with Ctrl+C.

## Hands-on employee workflow

**Before presenting:** Start `just demo`. Open the printed North Depot and Intermodal Carrier dashboard URLs in separate tabs. Sign in as `gate-clerk` at North Depot and `admin` at Intermodal Carrier using `password123`. Sessions are held in memory, so use the dashboard's Refresh button instead of reloading the tab. No browser extension, Playwright installation, or terminal interaction is needed during the employee walkthrough.

To demonstrate dispute resolution, sign in at North Depot as `adjudicator` and use **Facility reports → Port authority actions**. The server submits the transactions with the port authority wallet.

1. **Start on the North Depot dashboard.** Four containers share the same registry. `MSCU1234568` has a failed inspection and open dispute. Show the Critical certificate and its four signers. `MSCU1234569` is in storage, and `MSCU1234570` awaits custody acceptance.
2. **Open RETURN-42 on MSCU1234567.** The previous port cycle closed with 120 demurrage and 80 detention units. A dispatcher has planned a separate road trip for the empty container. Scroll to the timeline for the depot’s intake, inspection and allocation notes. The carrier keeps its own booking notes. Expand a registry event to see its block, log index and transaction hash.
3. **File the gate report.** Choose **Facility reports → Report gate-out → Use current UTC time → Save gate-out**. The clerk records a local observation. The NFT owner and blockchain custodian stay the same.
4. **Share with the carrier.** Select **Share gate-out → Prepare report package → Copy package**. Switch to the carrier tab, open `MSCU1234567` and choose **Facility reports → Import partner report**. Paste and save. Find **Partner gate-out reported** and **Verified signature** on the timeline. Neither the clerk's login nor the depot's entire private trip history was transferred.
5. **Optional:** In the carrier tab, open the admin account menu and **Manage employees** to show the local accounts. Return to the dashboard to compare the same finalized block and independent organization identities.

### What is being demonstrated?

* **Employee identity:** Each host authenticates its own users. An admin provisions accounts, dispatch plans trips, a facility reporter files observations, and a reviewer reads records. The prototype checks roles and facilities in the API. No employee needs a blockchain key to file a gate report.
* **Shift notes:** Use **Facility reports → Record milestone → Description** as a reporter or dispatcher. Choose **Damage reported** to describe a defect. Gate reports and corrections also accept descriptions. Notes stay local. The `rail-desk` account can record carrier milestones. Compare the depot’s seal inspection notes on `MSCU1234568` with the carrier’s collection suspension.
* **Organization attestation:** The host signs an export with its own report key. The importing organization checks the signature and directory. Reporting an event and transferring custody are separate actions.
* **On-chain authority:** The server uses a dedicated authority wallet for adjudication and records the requesting employee in the local database. Only the `adjudicator` role can ask it to qualify, resolve or reinspect. The contract still checks whether the wallet is a valid authority. Other registry wallet actions still use the relevant party’s connected wallet.
* **Two local network setups:** `just demo-sim` models three ports inside each API and supports experimentation with reputation and changing membership through the separate simulator harness. `just demo` runs four fixed-member validators with independent keys and vote locks in separate containers. The two APIs consult different validators and verify certificates independently. Routine and Transfer require at least three signatures; Critical requires four. Both setups use Anvil for EVM execution on one machine.

### Optional preparation tools

`just accounts` lists the dashboard links, seeded logins, local RPC URL and authority address. The shared password applies only to seeded accounts in disposable presentation environments. Keep the services on loopback. New employee invitations still generate individual passwords.

Outside the presentation, an organization can opt in by setting `ORG_AUTHORITY_KEY_FILE` to a protected file containing its dedicated EVM signing key and `ORG_AUTHORITY_CHAIN_ID` to the expected decimal chain ID. The key is separate from the organization’s report-signing key. Fund the wallet on the intended network and grant it port authority in the registry. Use the wallet exclusively through this service; replicas must share the organization database to coordinate submissions. Leave the key setting unset on hosts that do not act as a port authority.

`just network` compares both running applications' finality snapshots. `just results` formats the saved measurements without starting Docker. `just simulate` summarizes fresh fault scenarios. `just evaluate` and `just arrivals` regenerate detailed experimental output. None of these commands is part of the employee walkthrough.

## Optional browser automation

For automated checks and the separate guided wallet walkthrough, install the host dependencies first:

```sh
npm --prefix apps/web ci
npm --prefix apps/web exec -- playwright install chromium
```

`just rehearse` runs the three browser suites. `just walkthrough` runs the guided wallet journey below. Run one automation at a time and avoid editing source files during these runs because the development containers watch the working tree.

## Guided port journey

`npm --prefix apps/web run demo:port` opens a dedicated Chromium window. Watch it alongside the terminal. Use Enter in the terminal to submit each prepared form. Leave navigation and submission to the runner until the final dashboard prompt. No extension, seed phrase, or real funds are needed. The Anvil wallet bridge exists only in the controlled browser page.

| Stop | What to show |
| --- | --- |
| Registry | Two registered NFTs. `MSCU1234568` has already changed custody. Follow `MSCU1234567` through its first port cycle. |
| Credits | Owner rewards the vessel wallet; the vessel burns 1 PLCR for tracking access. The entitlement is tied to this equipment ID. |
| Manifest and receipt | Routine arrival, then separate vessel proposal and terminal acceptance. The NFT owner stays the same. A competing recipient and a premature receipt are rejected. |
| Storage and inspection | Failed inspection escalates to Critical. The terminal reports a seal incident. An independent authority qualifies and upholds it, then checks the repaired seal. |
| Customs and carrier | The browser hashes `release.txt` locally. The terminal and carrier sign the next handover. |
| Dispute | The recipient opens case #2. Inspect the blocked next step, the Critical badge and three votes. An exit attempt fails. The authority qualifies and dismisses the case. A modified release still fails. |
| Exit and return | Anvil advances by 3,601 seconds before exit and 7,201 seconds after delivery. The carrier returns custody to the terminal. Empty return closes the cycle at 120 demurrage and 80 detention units. Dates use the Anvil clock. |
| Dashboard | Inspect handovers, latest cases, deadlines, receipt-to-exit time and validator participation. Open the history and expand an event. For the release, verify a file containing exactly `signed release document` without a newline. |

The terminal prints the expected contract errors from simulated `eth_call` attempts. Rejected calls do not enter the finalized timeline. The dashboard loads current finalized records on demand. Refresh after writes elsewhere; the registry, detail and validator requests can observe different heights while the chain advances.

## Choose a separate scenario

| Command | Purpose |
| --- | --- |
| `npm --prefix apps/web run test:walkthrough` | Same guided transactions and dashboard checks, headless |
| `npm --prefix apps/web run test:port` | Run port contracts and rejection checks through the API without the browser or credits |
| `npm --prefix apps/web run demo:organizations` | Open the two URLs and sign in with the printed local admin passwords. Inspect the partner directory on Dashboard. Manage independent employees and exchange signed gate reports. |
| `npm --prefix apps/web run test:organizations` | Automate organization isolation, signed reports, tampering rejection, corrections, revocation, custody, ownership and Critical holds |
| `npm --prefix apps/web run test:e2e` | Road dispatch, facility reporting, late gate-in, correction history and reload |
| `docker compose run --rm --no-deps -T api go run ./cmd/portline-sim` | 26 local scenarios including conflicting votes, a partition, recovery, quarantine and membership |

The two-organization apps keep their own databases. The single-host port demo uses wallet roles; its organization directory is intentionally empty. See [standalone validator](validator.md) for separate signed processes.

## Reproduce the experiments

```sh
docker compose run --rm --no-deps -T api go run ./cmd/portline-sim --evaluate > consensus.jsonl
npm --prefix apps/web run evaluate:load > arrivals.log
grep '^{' arrivals.log > arrivals.jsonl
```

Keep the host otherwise idle and record CPU, Docker resource limits and commit with the results. The simulator emits one JSON object per condition; rerun to assess timing variability.

### Example run

The [arrival results](arrivals.jsonl) and [simulator results](consensus.jsonl) were collected locally on x86-64 with Docker 29.10.2, four logical CPUs and about 17.4 GiB available to Docker. Other checks were running on this host during the campaign; use the timings as examples of the output and repeat on an idle machine for comparisons.

| Arrivals per burst | Median execution | Median time through finality | Median finalized TPS |
| ---: | ---: | ---: | ---: |
| 1 | 9.81 ms | 23.23 ms | 43.05 |
| 10 | 63.56 ms | 81.86 ms | 122.16 |
| 60 | 143.20 ms | 159.11 ms | 377.10 |

All 213 arrival transactions succeeded. Of 630 independent simulator trials, 570 finalized. The 60 stalled trials were the two Critical conditions with ten unavailable or conflicting voters. The continuous transition run finalized 180 blocks across 179 mode switches and 12 membership changes. Under repeated poor findings the first six validators' share of Routine proposals fell from 34/180 to 3/180. Proposer fairness also fell, from 0.885 to 0.709.

### Measurement details

* **Faults:** Each mode runs 30 fresh trials per condition with 30 validators and a rotating affected set of 0, 3, 6 or 10 (0%, 10%, 20%, one third). Crash faults go offline. In the conflicting-vote model, affected validators vote on another candidate, then attempt a second vote that the simulator rejects. The proposer remains honest. `successRate` counts finalized trials. Critical needs 24 votes, so both one-third cases must stall. This tests availability and vote locks under a bounded fault model.
* **Timing and cost:** Nearest-rank p50/p95 in microseconds measure local processing from the start of the attempt, including conflict injection where applicable. Detection ends after the last conflicting vote is rejected. Reaction ends at certificate application, when the quarantine is committed. Missing finality and reaction are null. `attemptP50Us` includes unsuccessful attempts. Approximate communication uses JSON certificate length and logical vote deliveries, including self-delivery: `(voters − 1) × online + 1`. This excludes proposals, transport headers, retries and signatures.
* **Fairness and trust:** Jain's index is `(sum x)² / (N × sum x²)` over all validators, including zero counts. Certificate voter counts reflect the simulator's sorted delivery order and early quorum. Routine proposer counts use the weighted selector on identical sequences of 180 block hashes. Compare the first six ports' selection share and score with and without repeated poor reliability, punctuality, document and incident observations. This measures exposure to flagged proposers and the fairness trade-off; it cannot establish real-world incident prevention.
* **Transitions:** A continuous 180-block sequence rotates Routine, Transfer and Critical with twelve admissions/removals at Critical heights. Every decision must preserve the expected mode, parent and height. The port walkthrough separately checks classification from real EVM logs.
* **Load:** Nine bursts of 1, 10 and 60 distinct arrivals (three trials each) use fresh registrations and one shared manifest per burst. The runner checks receipts, advances manual finality and checks the projected count and a sample history. `executionMs` includes RPC submission, manual mining and receipt retrieval. `finalityMs` adds the status request and API round over loopback. `finalizedTPS = size × 1000 / finalityMs`. Setup, registration and projection checks are outside this interval. Gas is summed from arrival receipts. These are local batch measurements; they do not estimate public-chain or distributed-network capacity.
