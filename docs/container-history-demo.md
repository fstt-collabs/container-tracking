# Search and report a container trip

The local interface uses the [movement API](movement-api.md) and the existing finalized registry. The steps below exercise the depot-to-terminal pilot for #23. They create persistent local data. Use an idle demo chain and synthetic references.

For a disposable environment that runs the walkthrough automatically, see [Verify the depot-to-terminal demo](depot-to-terminal-e2e.md).

## Before opening the page

1. Follow the [README](../README.md#register-a-container) to set up the stack, deploy the registry and finalize a container. This example uses MSCU1234567. A registration must appear at /containers before it can be found by number.
2. Follow the [demo setup](movement-api.md#run-the-local-demo). Set MOVEMENT_DEMO=true and configure five distinct tokens in the ignored host .env file. Apply the changes with `docker compose up -d --wait api`. Check `/api/finality` to confirm registration is finalized.
3. Open [the registration list](http://localhost:5173/containers). Use the configured Vite port if different. If Docker Desktop misses file changes, run `docker compose restart web` and wait for the dev server.
4. Choose **Demo access**, select a role and paste only that role's local token value. The selector controls which actions appear. The server authorizes each request using the token. Access is held in memory for the current tab. Switching roles, signing out or reloading clears the previous credential. Do not include tokens in screenshots or recordings.

| Role | Host .env key | Task |
| --- | --- | --- |
| Operations | DEMO_OPS_TOKEN | Search and inspect history |
| Dispatcher | DEMO_DISPATCH_TOKEN | Plan road, rail or sea legs |
| North Depot | DEMO_DEPOT_TOKEN | Report or correct depot gates |
| Rail Terminal | DEMO_TERMINAL_TOKEN | Report or correct rail terminal gates |
| Terminal supervisor | DEMO_SUPERVISOR_TOKEN | Report or correct gate-in as another terminal operator |
| Sea Terminal | DEMO_SEAPORT_TOKEN | Report or correct sea terminal gates (optional) |

## Walkthrough

1. As **Operations**, search for ` mscu1234567 `. Check that the result opens the same URL as the registration link. Copy the link and record the owner, current custodian, pending recipient if any, and the ordered block, log and transaction references. A direct link shows finalized custody without demo access.
2. Switch to **Dispatcher**. Expand **Plan a road trip**, optionally enter DSP-022 and save. Note the generated trip ID. Check that North Depot and Rail Terminal are visible and both gate reports are pending. Each plan creates a separate trip even if the reference is reused.
3. Switch to **North Depot**. Verify the trip ID, expand **Report gate-out**, enter 15 December 2026 at 08:18 with offset +01:00 and evidence DEP-022-OUT. Save. Expect **Awaiting gate-in report**, North Depot and 07:18 UTC. The last reported checkpoint does not establish the truck's current location.
4. Switch to **Rail Terminal**. Report gate-in for the same trip at 09:14 on the same date with offset +01:00 and evidence TRM-022-IN. The effective checkpoint should now be Rail Terminal at 08:14 UTC, with a separate actual server entry time.
5. Switch to **Terminal supervisor**. Expand **Correct gate-in**. The existing time is prefilled in UTC. Change it to 08:12 UTC, keeping +00:00, or enter 09:12 with +01:00. Supply a reason such as “Checked gate receipt” and save.
6. As **Operations**, expand **View original and revisions**. Confirm the original 08:14 UTC entry by terminal-1 and effective 08:12 UTC revision by terminal-2, both entry times, the source, evidence and reason. Refresh custody and compare with step 1. The reporting steps must leave finalized custody untouched.
7. Open the copied link in a fresh tab. Re-enter demo access, select the same trip ID, and confirm the correction persists. The timeline includes all trips. **Facility reports** and **Journey overview** use the selected leg. If a terminal report was entered before a depot report, the terminal stays the latest checkpoint for that leg.

## Extend the journey

As **Dispatcher**, choose another mode in the plan form. Set the previous destination as the origin, choose a different destination and specify the load state. Reuse the trip reference to group related legs. Each leg gets its own ID. Origin reporters can record gate-out and destination reporters can record gate-in. Use **Record milestone** for inspections, empty returns, maintenance and other operations. The trip reference is optional for milestones that occur between trips.

Press `/` to search finalized registrations by number or equipment ID. Choose a result with the arrow keys and Enter. Use the timeline tabs to filter events and expand an entry to see its source. The **Newest first** button reverses the ordering within each history. The chain provides block and log positions; reported milestones have UTC times.

## Find a trip by reference

Open **Find trip** above the trip history. Enter an ID such as #42, part of a dispatch reference, a facility name or a gate receipt. Narrow the matches by checkpoint status. A receipt from an earlier version identifies the trip and the original report. Select the result and expand the relevant gate to compare versions. The current checkpoint stays effective. Closing the finder leaves the current trip and unsaved form alone.

## Reopen a specific trip

Choose a trip and use **Copy trip link**. If clipboard access is unavailable, select the displayed URL and copy it manually. The link includes only the equipment ID and trip ID. Open it in another tab and enter your own demo access. Verify that the same trip opens even when a newer plan exists. Bare container links still open the newest plan.

If the trip is missing or the link has conflicting IDs, no reporting form appears. Check the container, then choose the intended trip explicitly or use **Clear trip link** to return to the default view. The custody section remains available.

## Recovery checks

- Use a missing number, then correct the input and retry. Public registration search works without demo access. Facility reporting requires the demo and a valid token.
- In two tabs open the same effective terminal report for correction. Save one. Submitting the older version from the other tab should require reloading and reviewing the newer entry.
- If a save times out, reload reports before submitting again. If the write succeeded and refresh failed, retry the read only.
- Use browser request blocking for the movement URL only. Confirm custody remains visible. Unblock and retry. Repeat with the exact custody detail URL while leaving the movement URL available.
- Check Tab, Enter, Escape, zoom, and a narrow viewport. Full identifiers are available via the registration disclosures and on the detail page.
