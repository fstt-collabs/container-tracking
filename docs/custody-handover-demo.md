# Custody handover walkthrough

This walkthrough exercises the local `ContainerRegistry` and the finalized custody view. It becomes end to end runnable when the API detail endpoint from #12 is available. The current branch does not implement `GET /api/containers/:equipmentId`, and Docker Desktop was unavailable during this review, so no live contract-to-UI run is claimed.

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

   Record the receipt block. Submit `/api/finality/round` once per Anvil block until the finalized height reaches that block, following the [registration walkthrough](../README.md#register-a-container). Open `http://localhost:5173/containers/MSCU1234567` and confirm the owner, initial custodian, and registration transaction appear.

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
