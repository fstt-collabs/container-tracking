# Custody handover walkthrough

Use the local Compose stack and the steps in [Register a container](../README.md#register-a-container) to deploy the registry, configure the API, and submit a registration. Start with a fresh equipment ID and use distinct funded Anvil accounts for the registrar, current custodian, and incoming recipient.

Set `CONSENSUS_MODE=manual` in `.env` and recreate the API before stepping through the rounds. After each transaction, note the receipt's block number and run this command from the host once per block until `finalized.height` reaches the receipt block:

```sh
curl -fsS http://localhost:5173/api/finality/round \
  -H 'Content-Type: application/json' -d '{"proposer":"north-port"}'
```

1. **Finalize registration.** Refresh the registrations at `http://localhost:5173/containers` and follow the equipment ID link. Confirm the owner, initial custodian, and registration block and transaction hash appear. There should be no pending recipient.
2. **Propose a handover.** In the dev shell, set `incoming` to the recipient's address. Sign with the current custodian's account:

   ```sh
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'proposeCustodyTransfer(bytes32,address)' "$equipment_id" "$incoming"
   ```

   Reload the detail page before advancing finality. It should still show only registration and no pending recipient. Finalize the proposal and reload. The pending recipient should appear, but the current custodian should stay the same.
3. **Accept the handover.** In the dev shell, sign with the incoming recipient's account:

   ```sh
   cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
     'acceptCustodyTransfer(bytes32)' "$equipment_id"
   ```

   Reload before advancing finality. The original custodian and pending recipient should still be visible, with no acceptance in the timeline. Finalize the acceptance and reload. The incoming recipient should now be the current custodian, the pending recipient should clear, and the timeline should still show all three events in block and log order with their transaction hashes.

To check the not-found state, visit `/containers/0x0000000000000000000000000000000000000000000000000000000000000000`, assuming that ID was never registered. To check the request failure state, stop the API with `docker compose stop api` and reload the known detail URL. Restore the API with `docker compose up -d --wait api`.
