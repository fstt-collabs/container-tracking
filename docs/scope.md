# Project scope: container life cycle

Track a reusable logistics container from registration to retirement. The container has its own identity and history, independent of any shipment, trip, or cargo. One container can make many trips, change owners or custodians, be repositioned empty, and return to service after repair.

## Equipment and transport

- **Equipment:** Start with intermodal freight containers. Keep the equipment type separate from the movement mode. A container can move by road, rail, or sea; a movement can also stay entirely on land.
- **Trips and legs:** A trip can have several legs with different carriers, modes, and locations. A leg can move a loaded or empty container. A storage period at a yard, depot, or warehouse can occur between trips or during one.
- **Air:** Model air as a distinct mode with compatible equipment, such as an air cargo unit load device (ULD). If cargo transfers from a freight container to a ULD, record that link off-chain and track the two assets separately. Their custody and equipment IDs do not carry over.
- **Parties:** Owners, custodians, facilities, carriers, and inspectors can be different organizations. A custody handover does not transfer registered ownership. The prototype records ownership claims for this system; it does not establish legal title.

## End-to-end workflow

| Stage | What the app supports |
| --- | --- |
| Register and commission | Register an equipment ID and type, identify the owner and first custodian, and put the asset into service. |
| Allocate and prepare | Assign the asset to a trip or empty repositioning leg. Record pickup instructions, loading, seal details, and documents where applicable. |
| Move and hand over | Record departures and arrivals by leg. The current custodian proposes a handover to a named recipient, who accepts it. Keep both signatures verifiable in the trip timeline. |
| Inspect and release | Log damage, seal issues, or missing documents. An authorized party can place a hold and clear it after resolution. A release names the pickup party; a hold blocks collection even if pickup was already authorized. |
| Deliver, unload, and return | Record delivery and unloading. Return the empty container to a depot, put it in storage, or assign it to another trip. Close the trip while keeping the asset history. |
| Maintain, transfer, and retire | Track inspections and repairs between trips. Return repaired assets to service, transfer registered ownership independently of custody, or retire the asset so it cannot start a new handover. |

## Contract and storage boundary

**One contract validates the actions that organizations need to verify independently.** It stores the minimum state needed to enforce registered ownership and custody, the pending recipient, active holds, pickup authorization, and retirement. Authorized wallets change this state, and contract events record what happened. Participants sign with their own wallets. Go and PostgreSQL must not grant an action the contract would reject.

**PostgreSQL stores operational data:** equipment details, organizations, locations, trips and legs, milestones, inspections, and document metadata. It also holds a queryable copy of contract events for the dashboard. Rebuild that copy from the chain when necessary. Store uploads in a file volume in local development; keep personal data, documents, and photos off-chain. For a receipt that needs independent verification, commit a hash of the exact file bytes to the chain and give the parties a copy of the file. The hash verifies the copy; it does not store it or guarantee that it remains available.

**The prototype models trust boundaries explicitly.** Anvil is a single local node. It demonstrates signature checks and contract enforcement, but does not demonstrate a decentralized network or verify the physical location, condition, or movement of equipment. A wallet must be assigned to an organization and given the appropriate contract authority before it can act for that organization.

## First release and demo

The first release covers the workflow with manually recorded milestones, a searchable asset list, and one timeline per container across trips. It demonstrates road/rail and road/sea combinations, custodial handovers, a release hold, return and reuse, and maintenance or retirement. Air equipment and transloading fit the same model; a separate air scenario is a stretch goal.

1. Register a container at a depot. Move it by truck to a rail terminal and show both legs on its timeline.
2. Record a damaged seal and place a hold. The approved carrier tries to collect the container and the contract rejects the transaction.
3. Clear the hold after reinspection. The approved carrier accepts custody. Show the actors and the transaction for each decision.
4. Return the container empty and assign it again. Show the new trip alongside the old trip in the same asset history, then take the asset out of service and retire it.

The [depot-to-terminal reporting workflow](depot-to-terminal-reporting.md) covers the first road leg, including dispatch, gate reports, and operations review.

The prototype excludes live GPS or carrier integrations, route optimization, payments, and customs or legal-title systems.
