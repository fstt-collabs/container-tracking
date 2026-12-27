# Backend API

Use `http://localhost:5173` through the development proxy. Deploy the updated `ContainerRegistry` and set `CONTAINER_REGISTRY_ADDRESS` to enable registry reads and transaction preparation. An existing deployment can still be read, but needs redeployment to use the new contract functions; contract storage is not migrated between addresses.

## Wallet actions

`POST /api/containers/{equipmentId}/transaction` accepts `application/json` and returns `to`, `data`, and `value` for the caller's wallet to sign and send to Anvil. The equipment ID is a `0x`-prefixed `bytes32`, for example the output of `cast format-bytes32-string MSCU1234567`. The API holds no signing keys; the contract checks the signer.

| `action` | `addresses`, in order | Signer |
| --- | --- | --- |
| `register` | Owner, initial custodian | Registrar (deployer) |
| `proposeCustody` | Incoming custodian | Current custodian |
| `acceptCustody` | Omit | Pending custodian |
| `authorizePickup` | Pickup party | Owner |
| `revokePickup` | Omit | Owner |
| `placeHold`, `clearHold` | Omit | Owner |
| `transferOwnership` | New owner | Current owner |
| `retire` | Omit | Owner |

For example, `{"action":"placeHold"}` prepares a hold call. An active hold blocks acceptance, and an active pickup authorization limits acceptance to the named party. A successful acceptance consumes the authorization. Retirement clears the pending transfer and pickup authorization and stops future handovers. Ownership changes independently of custody.

`GET /api/containers` and `GET /api/containers/{equipmentId}` expose the finalized owner, custodian and `lifecycle` (`held`, `retired`, optional `pickupParty`). Detail also includes ordered registry events with their block number, log index and transaction hash. After signing, check the transaction receipt on Anvil and compare its block number to `GET /api/finality`. Use `GET /api/chain/verification` to verify the stored certificate history against Anvil.

## Operational API

Enable `MOVEMENT_DEMO=true` and configure the five bearer tokens described in the [movement API](movement-api.md). Configure `DEMO_SEAPORT_TOKEN` to allow Sea Terminal reporting. These identities and facilities are for the local demo.

- `GET /api/facilities` lists North Depot, Rail Terminal and Sea Terminal.
- `POST /api/movements` takes the existing equipment and facility IDs and optionally `mode` (`road`, `rail`, `sea`), `tripReference`, and `loadState` (`empty`, `loaded`). Use the same `tripReference` across related legs, or create a reverse movement for an empty return. Retired containers cannot start new movements.
- `GET /api/containers/{equipmentId}/movements` lists the legs and gate reports. The existing report and correction routes use the planned origin or destination to check which facility may report.
- `POST /api/containers/{equipmentId}/operations` attaches an off-chain record. Dispatch and facility reporters can submit `kind`, `occurredAt` (RFC 3339), and optional `tripReference`, `details`, and `evidenceReference`. The API assigns the author, organization, facility (if applicable), and recorded time.
- `GET /api/containers/{equipmentId}/operations` lists the container's records ordered by occurred time and record ID. A late operational report remains possible after retirement.

Supported `kind` values: `commissioned`, `allocated`, `loaded`, `sealed`, `inspected`, `damage_reported`, `document_recorded`, `delivered`, `unloaded`, `empty_returned`, `stored`, `reassigned`, `maintenance_started`, `maintenance_completed`, `returned_to_service`, and `trip_closed`. These are attributed reports. Trip references group legs and reports without enforcing trip state. Evidence references point to material stored elsewhere; this API does not upload files. Wallet signing, production identity, and partner integrations are outside this local backend.
