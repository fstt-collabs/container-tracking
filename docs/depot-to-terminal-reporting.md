# Depot-to-terminal reporting workflow

This pilot follows one planned empty-container truck move from a depot to a terminal. Dispatch creates the plan, the two facilities report their own gate passages, and operations reviews the resulting container history. The plan and both reports describe the same movement of an already registered container.

The walkthrough uses synthetic organizations, references and times. It is a desk review of who knows what at each step. See [issue #21](https://github.com/fstt-collabs/container-tracking/issues/21) for the acceptance criteria and [project scope](scope.md) for the full container life cycle.

Sample movement `MOVE-021` runs from North Depot to Rail Terminal on 15 December 2026. The road leg ends at terminal gate-in. The sample stops there, before any onward rail leg.

## Container and movement identifiers

Operators use the operational container number, `TSTU0000210` in this example. Dispatch takes it from the registered container assignment. Each gate reads the number from the container or its local gate record and matches it to the assigned move. Operations uses the same number to search the container history.

For the pilot, trim surrounding whitespace and match the number case-insensitively against the registered container. The internal equipment ID still identifies the container behind its stable detail link. The movement ID identifies this particular leg and prevents successive trips of the same container from being mixed. If several moves match a container number, use the facility and dispatch or appointment reference to identify the intended move before filing a report. Escalate unresolved mismatches to dispatch or operations.

Dispatch references, appointments and gate receipts are optional lookup or evidence references. A shipment record is unnecessary for this move.

## Dispatch plans the move

The dispatcher at Pilot Dispatch creates the plan before the truck is sent. They already have the assigned container number, named origin and destination, and any local work-order reference. At 08:00, dispatch records the road movement for `TSTU0000210` from North Depot to Rail Terminal with optional work-order reference `DSP-021`. The plan is visible as soon as dispatch saves it.

The work order is evidence of the assignment. Operations sees the planned route and that gate reports are pending. The dispatcher may share the container number and movement details with both facilities so that each can locate the correct plan when the truck arrives.

## Depot reports gate-out

The North Depot gate operator observes the empty container leaving and can report the departure once the gate passage is in the local record. The operator has the physical container number and can use the dispatch reference to disambiguate the movement. A depot gate-log entry or equipment interchange receipt (EIR), where the site issues one, is a candidate reference.

In the walkthrough, `TSTU0000210` passes the depot gate at 08:18. The depot operator records the passage at 08:22 with reference `DEP-021-OUT`. Operations now sees North Depot as the last reported checkpoint and sees that a terminal gate-in report is awaited.

## Terminal reports gate-in

The Rail Terminal gate operator observes the empty container being admitted and can report the event once the terminal has logged the passage. The operator has the container number and may use an appointment reference to match the existing movement. A terminal gate-log entry, interchange receipt or admission ticket can supply a reference if available.

In the on-time walkthrough, the terminal records the 09:12 gate-in at 09:16 with reference `TRM-021-IN`. Operations now sees Rail Terminal as the last reported checkpoint and the gate-in wait clears for this move. The planned destination and the reported passage are both visible. Each gate report can be recorded with a missing evidence reference when the operator has confirmed the passage.

## Operations reviews the history

The operations reviewer opens the container history by operational number as soon as the plan or a report is available. The reviewer sees the planned route and, for each recorded checkpoint, the facility, reporting organization, reported occurrence time, time of entry and any evidence reference. The reviewer can compare a report with its source record through the issuing facility. This review is a read of the current records and does not create a gate event.

For this leg, show the effective terminal report as the latest checkpoint when it exists. Otherwise, show the effective depot report or the plan with both checkpoints pending. Report entry order alone cannot move the last reported checkpoint back to the depot.

## Vocabulary and timestamps

Use the DCSA terms **equipment**, **gate-out** and **gate-in** for passages of the empty container. A dispatch plan describes an expected move. A gate report describes a passage its source reports as having occurred. DCSA's equipment event model distinguishes planned and actual events, as well as event occurrence and event entry creation. [DCSA Track & Trace](https://dcsa.org/standards/track-and-trace) · [DCSA Information Model, equipment events](https://reference.dcsa.org/files/content/standards/guidelines/information-model-2022-1/dcsa-information-model-2022-1.pdf#page=100)

The occurrence time is the time of passage supplied by the reporter. The recorded time is set by the server when it accepts the entry. The examples show both times on 15 December 2026 at UTC+01:00. Keep both instants and show their time zone or offset to readers.

This vocabulary supports consistent labels. Local roles, permissions and correction rules below are pilot decisions. The application data model is defined by the follow-up implementation.

## Missing gate-in report

If the terminal report is absent at the 10:00 review, show **Awaiting gate-in report**. The last reported checkpoint remains North Depot at 08:18, recorded at 08:22. The planned destination is still Rail Terminal.

The label describes a gap in reporting. The current physical location is unknown from these records. Operations asks the terminal to check its gate log using the container number and any appointment reference. If the facility cannot confirm an admission, the wait state persists. The pilot uses a manual follow-up point, with no universal overdue threshold.

## Late gate-in report

In the exception walkthrough, the terminal finds the gate record after the 10:00 review. At 12:40, a terminal operator files a gate-in with an initially transcribed occurrence time of 09:14 and reference `TRM-021-IN`.

Accept the report for its earlier occurrence time, clear **Awaiting gate-in report**, and show Rail Terminal as the latest reported checkpoint. Show the submitted occurrence time of 09:14 alongside the server-recorded time of 12:40 and the terminal as source. The gap is a reporting delay. It supplies no evidence that the truck itself arrived late.

## Correction authority

| Record | Who can correct it in the pilot | Scope |
| --- | --- | --- |
| Dispatch plan | Authorized dispatcher from the planning organization | Fix dispatch reference or planning details before gate reports exist. Once a report exists, preserve the container and endpoints used to attribute it and escalate a wrongly assigned plan. |
| Depot gate-out | Authorized depot reporter for the original reporting organization and origin facility | Correct its own report. A different staff member at the same authorized facility may correct it on a later shift. |
| Terminal gate-in | Authorized terminal reporter for the original reporting organization and destination facility | Correct its own report under the same facility rule. |
| Operations review | Operations reviewer with read access | Request a correction and inspect the audit trail. |

The server derives the reporting organization and facility from the authenticated reporter and checks them against the relevant movement endpoint and original report. A dispatcher, a reviewer, and a reporter from another facility have no gate-report correction authority. A report tied to the wrong container, movement or checkpoint needs escalation to the issuing facility and operations. The ordinary correction flow preserves those links.

## What a reader sees after a correction

At 13:05, the terminal supervisor checks receipt `TRM-021-IN`, finds that the 09:14 entry was a transcription error, and appends a correction with the actual occurrence time of 09:12. Operations sees **Corrected** on the effective terminal checkpoint, the corrected occurrence time, its reporting source, and the correction entry time. The history still shows the original 09:14 value, the 12:40 entry time, its source and reference, and the reason for the revision.

Keep the original report and each revision. A correction references the current effective version and carries the replacement occurrence time, evidence reference if available, reason, author, source facility and organization, and its own server-recorded time. If two corrections target the same version, keep a single accepted successor and ask the second reporter to reload before submitting another correction. Make the original and all accepted revisions inspectable for both gate checkpoints.

## Operational reports and finalized custody

Keep the plan, gate reports, and corrections in PostgreSQL. The container detail shows them alongside finalized registration and custody events. A reported gate passage describes a facility's observation. Only finalized contract events establish current registered custody and supply chain transaction references. A gate report leaves the custodian unchanged and emits no contract event.

Display operational source and times with the facility reports. Display block, log and transaction references with the finalized custody history. If a contract event has no occurrence timestamp, preserve its block and log order in that history without assigning it a position in the sequence of facility passage times. See the [custody handover walkthrough](custody-handover-demo.md) for the finalized view.

## Handoff to implementation

- [Issue #20](https://github.com/fstt-collabs/container-tracking/issues/20) can use these pilot defaults for movement storage and reporting identities. Search by operational number and return the stable container detail identifier. Link each gate report to the movement, derive its organization and facility from the reporting identity, and preserve the supplied occurrence time and server entry time. A correction targets the effective version, has a reason, and preserves its predecessors. Cover wrong-facility attribution, delayed entry and authorized corrections in implementation tests.
- [Issue #22](https://github.com/fstt-collabs/container-tracking/issues/22) can use the planned route, effective checkpoint, wait state, report provenance and correction history as fixture requirements for the container page. Keep the finalized custody view separately identifiable on that page.
- [Issue #23](https://github.com/fstt-collabs/container-tracking/issues/23) can use the [desk walkthrough and operator questions](depot-to-terminal-pilot-review.md) as expected outcomes for the integrated demo. Confirm the visible state after reload and capture operator feedback against the decision table when available.
