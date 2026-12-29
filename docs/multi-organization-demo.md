# Multi-organization traceability demo

Run two independently hosted Portline instances against one Anvil chain and one `ContainerRegistry`. Each organization has its own PostgreSQL database, employee accounts, and report signing key. The shared directory identifies approved organizations, their facilities, and their public report keys. An account in one instance cannot sign into the other. This demo uses the local simulator; to run actual validator processes and configure the apps to read their signed certificates, see [Standalone validator](validator.md).

## Run it

From the repository root, run `git submodule update --init` before the first deployment.

From `apps/web`, install dependencies with `npm ci`, then run `npm run demo:organizations`. The runner prints two loopback URLs and a fresh admin password for each instance. It deploys the registry and finalizes a sample container before printing the links. Press Ctrl+C to remove the disposable environment, including both databases.

Both instances reuse the same API binary and static web build. The containers do not install dependencies or compile on startup. Docker caches the builds between runs; each run still starts with fresh organization databases and a fresh Anvil chain.

1. On **North Depot**, sign in as `admin`. Open the account menu and choose **Manage employees**. Invite a dispatcher and a facility reporter assigned to North Depot. Copy each generated password when it is displayed and share it privately with the person testing that role.
2. Sign in as the dispatcher. Plan a road trip from **North Depot** to **Carrier Rail Terminal**. Sign in as the reporter and record gate-out. Under **Share gate-out**, prepare and copy the signed report package.
3. On **Intermodal Carrier**, sign in as its admin. Open the same container, choose **Import partner report**, and paste the package. Expand the partner gate-out in the timeline to see the organization, shared leg ID, signature, and revision history. Reimporting the same package is safe. If the depot corrects the report, export and import the updated package.
4. Optionally plan the matching leg in the carrier instance with the same shared leg ID and route. A reporter from Carrier Rail Terminal can then report gate-in and exchange it in the opposite direction. Exchanged reports appear in the timeline; only local reports change the local trip status.

For manual wallet actions, connect to the Anvil RPC shown by the runner (chain 31337). After the transaction, [advance finality](consensus.md#run-the-simulator) through the receipt block using **both** printed app URLs so both local projections catch up.

Run `npx playwright install chromium` if the browser is missing, then `npm run test:organizations` to exercise the browser flow automatically, including account isolation, unauthorized and altered packages, corrections, account deactivation, and custody and NFT ownership transfers after simulated finality. The original `npm run test:e2e` still runs the demo-token workflow.

## What is shared

| Record | Authority |
| --- | --- |
| Employee login, role, and local audit author | The employee's organization. A local admin can deactivate the account or change its assignment; either action revokes its sessions. Browser access also clears on reload. |
| Gate report given to a partner | A key authorized for the reporting organization in the receiving instance's directory. The receiving server also checks the facility, route endpoint, finalized container registration, shared leg ID, and correction sequence. |
| Registration, custody, holds, and lifecycle | The common Anvil registry. The deployer's registrar address registers containers. Contract rules govern which addresses can approve other actions. |
| Finality in this demo | Each backend runs the existing local simulator with the same seed configuration. They observe the same Anvil chain, but do not exchange votes or run distributed consensus. |

The signed package contains the route, equipment and registration identity, issuing organization, facility, and timestamps and IDs for the gate report and its revisions. Employee identities, notes, and free-text evidence stay in the source database. A signature verifies who attested to a report, not that the physical event occurred. The demo exchanges packages manually. Custody signing remains separate from organization login, and the report signing key cannot approve a custody action.

## Admit an organization

For the demo, founders agree on the directory out of band and configure matching copies. To admit a new organization, assign it an ID, agree on the facilities it can report for, and distribute its public report key in the shared directory. Give it its own application instance and database, configured against the existing registry; its admin provisions local employee accounts. The organization does not need a validator vote to participate.

The API reads `ORG_DIRECTORY`, `ORG_ID`, `ORG_REPORT_KEY_ID`, `ORG_REPORT_SEED`, and `ORG_ADMIN_PASSWORD` at startup. The seed is the base64-encoded 32-byte private Ed25519 seed corresponding to the configured public report key. Keep it local to the issuing instance. The bootstrap admin password seeds a fresh database; changing the environment variable does not reset an existing account. The demo runner generates the directory and credentials automatically.

To rotate a report key, distribute a directory containing the new public key, configure the issuer to use the new seed and key ID, and restart the instances. Removing an old key prevents new imports signed by it. Existing imports remain as historical attestations accepted at the time of import; the issuer can re-export its current history with the new key. Validator admission and operation, consensus networking, production identity, and automated report transport are separate milestones.
