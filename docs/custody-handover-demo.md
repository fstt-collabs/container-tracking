# Custody handover walkthrough

This walkthrough exercises the local `ContainerRegistry` and the finalized custody view. The #10 branch supplies the web detail route; its API endpoint is provided by #12. Use the isolated two-worktree setup below to verify them together without adding #12 backend changes to #10.

## Prepare the local stack

Start the stack and deploy `ContainerRegistry` as described in [Register a container](../README.md#register-a-container). Set `registry`, `owner`, and `custodian` to the deployed registry address, the owner address, and the first custodian address. Use three funded local Anvil accounts for the registrar, current custodian, and recipient. Keep the recipient's signing key available for the final acceptance.

In the dev shell, choose an equipment ID and recipient address:

```sh
equipment_id=$(cast format-bytes32-string 'MSCU1234567')
incoming=0x... # recipient address
```

## Register, propose, accept

1. Register using the registrar account that deployed the contract:

   ```sh
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'register(bytes32,address,address)' "$equipment_id" "$owner" "$custodian"
   ```

   Record the receipt block. Submit `/api/finality/round` once per Anvil block until the finalized height reaches that block, following the [registration walkthrough](../README.md#register-a-container). Open `http://localhost:5175/containers/<equipment_id>` using the full bytes32 value emitted by `cast format-bytes32-string`; confirm the owner, initial custodian, and registration transaction appear.

2. Propose custody from the current custodian account:

   ```sh
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'proposeCustodyTransfer(bytes32,address)' "$equipment_id" "$incoming"
   ```

   Finalize the proposal block in the same way. Confirm the pending recipient is shown, the current custodian is still the original custodian, and the proposal follows registration in the history.

3. Accept from the recipient account:

   ```sh
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'acceptCustodyTransfer(bytes32)' "$equipment_id"
   ```

   When prompted, sign with the incoming recipient account. Finalize the acceptance block. Confirm the current custodian changes to the recipient, the pending recipient clears, and the acceptance follows the proposal.

4. Reload the detail URL. Confirm all three finalized events remain in block and log order with their transaction hashes.

## Response expected by the web route

The #12 API returns `equipmentId`, `owner`, `custodian`, optional `pendingRecipient`, and `history` entries with event types `ContainerRegistered`, `CustodyTransferProposed`, and `CustodyTransferAccepted`, plus `blockNumber`, `logIndex`, and `transactionHash`. The web route maps those event names to the page's registration, proposal, and acceptance labels. The page sorts events by block and log index.

## Reproduce the isolated integration setup

Use the #10 and #12 worktrees as separate sources. Set these PowerShell variables to their local paths. The overlay publishes the API only to loopback on `8081`; the separate project name and `RPC_PORT` isolate its chain and database from other Compose projects.

```powershell
$issue10Root = 'C:\path\to\issue-10-worktree'
$issue12Root = 'C:\path\to\issue-12-worktree'
$reviewOverride = Join-Path $issue10Root 'compose.review.yaml'
@'
services:
  api:
    ports:
      - "127.0.0.1:8081:8080"
'@ | Set-Content -Path $reviewOverride

$env:RPC_PORT = '8546'
Push-Location $issue12Root
docker compose -p codex10 -f compose.yaml -f $reviewOverride --profile dev up -d --wait chain db api dev
```

Deploy the registry from the `dev` container using a funded local Anvil account. Set `CONTAINER_REGISTRY_ADDRESS` to the printed contract address and recreate only the isolated API:

```powershell
docker compose -p codex10 -f compose.yaml -f $reviewOverride exec dev forge create `
  --root contracts --rpc-url http://chain:8545 --broadcast --interactive `
  src/ContainerRegistry.sol:ContainerRegistry
$registryAddress = '0x...'
$env:CONTAINER_REGISTRY_ADDRESS = $registryAddress
docker compose -p codex10 -f compose.yaml -f $reviewOverride up -d --no-deps --force-recreate api
```

In a second shell, run the #10 frontend and use the visible browser at `http://127.0.0.1:5175`:

```powershell
Set-Location $issue10Root
$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:8081'
npm run dev -- --host 127.0.0.1 --port 5175
```

After each register, propose, and accept transaction, submit `/api/finality/round` for each block through the transaction's receipt block. Confirm the UI between each finality step as described above. When finished, stop only the review project and remove the temporary overlay:

```powershell
Push-Location $issue12Root
docker compose -p codex10 -f compose.yaml -f $reviewOverride --profile dev down -v
Remove-Item $reviewOverride
```

## Verified local run

The UI walkthrough was run against a separate Compose project named `codex10`, using local #12 worktree commit `842bbcb` for the API and the #10 frontend from this worktree. Anvil used port `8546`, the API used `8081`, and Vite used `5175`; the original Compose project was not touched. Docker Desktop and browser verification were available for this run. The #12 revision was local to its worktree; its remote push/merge state was not confirmed.

The demo registry was `0x5FbDB2315678afecb367f032d93F642f64180aa3`, with equipment ID `0x4d53435531323334353637000000000000000000000000000000000000000000` (`MSCU1234567`). The owner was `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, the initial custodian was `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`, and the recipient was the owner account.

| Finalized height | Result shown by the UI | Event transaction |
| --- | --- | --- |
| 1 | Registration still absent from the list and detail endpoint | — |
| 2 | Registration appears; initial custodian is unchanged | `0x25f64b624649fc508f974107c34b36db972b54f9a8da98f1411692c33abac029` |
| 3 | Pending recipient appears; current custodian stays `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x81b05f68ad418e083698405e2a2d403e7cfbcd11220ffdb471aff183305af1e1` |
| 4 | Pending recipient clears; custodian becomes `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0x607c272144fb8c504d836b4c23360b5e7a55deff6ac07c4f4ab3933a7bafa401` |

The list link opened the matching detail URL, and a direct reload retained the same history. The rendered timeline contained the registration, proposal, and acceptance in block order with their distinct transaction hashes. A valid unregistered equipment ID showed “Container not found.” Stopping only the isolated API produced “Could not load custody history: Request failed (500)”; the API was restored and the successful detail view rechecked afterward.

## Repeat the not-found and request-failure checks

With the isolated Vite app running, visit a valid bytes32 ID that was not registered, for example `http://127.0.0.1:5175/containers/0x0000000000000000000000000000000000000000000000000000000000000000`. The detail area should say “Container not found.”

To check request failure without changing the chain or database, stop only the API in the `codex10` project, then visit the registered container detail URL:

```powershell
Push-Location $issue12Root
docker compose -p codex10 -f compose.yaml -f $reviewOverride stop api
```

The detail area should show “Could not load custody history: Request failed (500)” from Vite's proxy. Restore the API with the registry environment value from deployment, then reload the known detail URL:

```powershell
$env:CONTAINER_REGISTRY_ADDRESS = $registryAddress
docker compose -p codex10 -f compose.yaml -f $reviewOverride up -d --wait --no-deps api
```

The test run restored the API and confirmed the complete three-event history again.
