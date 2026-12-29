# Port cycle, fees, and cases

Port operations extend `ContainerRegistry`. The contract keeps the container NFT, the two-party custody transfer, and a numbered cycle for each vessel arrival. The finalized app timeline includes each port event, its signer, its cycle and case references, and its SHA-256 evidence hash. Choose a local file in **Wallet actions** to calculate the hash, or expand a finalized event to check a local copy against the recorded hash. Files stay in the browser and should be retained in the organization's document store.

## Run the isolated port showcase

From the repository root, with Node and Docker Compose:

```sh
git submodule update --init
npm --prefix apps/web run test:port
```

The showcase deploys the registry on a disposable Anvil chain, starts a separate API and PostgreSQL database, and removes that environment at the end. It exercises two registrations, the vessel-to-terminal and terminal-to-carrier handovers, storage and inspection, an incident and a dispute, exit, recipient delivery, empty return, history, and fees. It checks rejection of a competing recipient, an unauthorized signer, receipt before custody, clearance after a failed inspection, exit during a dispute, and exit with an altered document hash. The general development and multi-organization demos keep their regular workflows.

## Run it manually

Use a new deployment of `ContainerRegistry` for this feature. Set `CONTAINER_REGISTRY_ADDRESS` as in the [README](../README.md#register-a-container); earlier deployments keep their existing registrations and history.

Before the first terminal receipt, the registrar enrolls the customs and inspection wallet and sets a tariff. Example from the dev shell:

```sh
cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
  'setPortAuthority(address,bool)' "$authority" true
cast send --rpc-url "$ETH_RPC_URL" --interactive "$registry" \
  'setPortTariff(uint32,uint32,uint64,uint64)' 3600 7200 120 80
```

Use the equipment page's **Wallet actions** with the appropriate signer:

1. The vessel custodian records arrival, the intended terminal and recipient, and the manifest hash. The vessel proposes custody to the terminal, which accepts and confirms receipt.
2. The terminal records storage using a location or storage-record hash. A port authority records the inspection. A failed inspection must be corrected before customs can authorize exit.
3. Customs authorizes a named carrier and binds its clearance to the transport document hash. The terminal proposes custody to that carrier, which accepts. At exit, the carrier must still be the custodian and submit the same document hash. Owner holds and unresolved cases block progression.
4. The designated recipient confirms delivery. The carrier transfers custody back to the terminal, which confirms the empty return and closes the cycle. The container can then start another cycle, with the previous one retained.

The ledger orders the steps through the contract state machine and uses block timestamps for terminal receipt, port exit, and empty return. It verifies the submitted evidence against the authorized hash; the signer is responsible for attesting to the actual event. The simulator and standalone validators share classification of Critical events such as failed inspections, exit approvals, exits, and actions on incidents or disputes.

### Demurrage and detention

Each cycle snapshots the configured free periods and daily rates at terminal receipt. Any part of a chargeable day counts as a full day after the free period:

| Fee | Starts | Stops |
| --- | --- | --- |
| Demurrage | Terminal receipt | Port exit |
| Detention | Port exit | Confirmed empty return |

The app displays both amounts at the finalized block. Rates are in the deployment's tariff units, such as minor currency units; the prototype calculates charges without collecting payments. A later change to the tariff only affects subsequent receipts.

### Incidents and disputes

The owner, custodian, terminal, recipient, or a port authority can file either an incident or a dispute on the current cycle using an evidence hash. An independent enrolled authority qualifies it with severity 1–3 and an assessment hash, then upholds or dismisses it with a decision hash. An authority involved as a party or reporter cannot adjudicate that case. Progress stays blocked while any case is open. The ledger retains the original evidence, assessment, and decision; the verdict does not alter the tariff or execute a payment.

## Whole-network simulation showcase

Run without starting the dev stack or touching any chain and database volumes:

```sh
go -C apps/api run ./cmd/portline-sim
# Or, using the project's Go container:
docker compose run --rm --no-deps -T api go run ./cmd/portline-sim
```

This opt-in program runs the same in-process simulator used by development. It emits newline-delimited JSON and checks healthy Routine, Transfer and Critical quorums, crash and conflicting-vote scenarios with 3, 6 and 10 of 30 ports, split-round recovery, membership admission, reputation changes, and temporary quarantine. The 10-of-30 case represents one third, and the simulator rejects a validator's second conflicting vote. These controlled observations and local processing times are for demonstration; they do not measure distributed network latency or replace the full evaluation campaign. For an actual network of signed validator processes, see [Standalone validator](validator.md).
