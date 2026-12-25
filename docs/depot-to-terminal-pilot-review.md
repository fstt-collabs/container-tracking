# Depot-to-terminal pilot review

Use this review with the [workflow and exception walkthrough](depot-to-terminal-reporting.md). The desk review uses synthetic records on 15 December 2026 in UTC+01:00.

## Desk walkthrough

| Step | Action | Expected operations view |
| --- | --- | --- |
| Plan | Dispatch saves `MOVE-021` for `TSTU0000210` at 08:00. | Planned origin and destination are visible. Both gate reports are pending. |
| Departure | North Depot submits the 08:18 gate-out at 08:22. | North Depot is the last reported checkpoint. The terminal gate-in report is awaited. |
| On-time branch | Rail Terminal submits the 09:12 gate-in at 09:16. | Rail Terminal becomes the last reported checkpoint. Both report times and sources are visible. |
| Missing branch | Operations checks at 10:00 without a terminal report. | Awaiting gate-in, with North Depot as the last reported checkpoint and Rail Terminal as the planned destination. |
| Late report | In the missing branch, Rail Terminal submits an occurrence time of 09:14 at 12:40. | The wait clears. Both times are visible with the terminal attribution. |
| Authorized correction | Rail Terminal appends the 09:12 correction at 13:05 with a reason. | The effective checkpoint shows 09:12, with a correction marker. The initial 09:14 report and both entries' sources and entry times are inspectable. |
| Rejected correction | North Depot or operations tries to correct the terminal's report. | The correction is denied. The effective checkpoint and history stay the same. |
| Custody comparison | Compare the finalized custody view before and after each step. | The same finalized custodian and chain references are visible throughout the scenario. |

The on-time branch and the missing branch are separate runs. The late report and correction continue the missing branch.

## Operator validation

No operator walkthrough or confirmation was available for this desk review. The DCSA references establish vocabulary. The following decisions remain pilot defaults until a facility or dispatch operator reviews them.

| Decision to validate | Pilot default | Ask during the walkthrough |
| --- | --- | --- |
| Who plans and which details are known | The dispatcher has the assigned number, facilities and an optional work order before departure. | Ask dispatch when the container number is fixed and what the driver and both gates receive. |
| Which identifier facilities use | Registered container number for lookup, then movement and optional local reference to disambiguate. | Ask both gates which number they can reliably obtain and how they distinguish repeated moves. |
| What counts as gate-out and its evidence | The depot reports actual departure using the local gate log or EIR when available. | Ask the depot which action is the official gate-out and which timestamp and reference its log provides. |
| What counts as gate-in and its evidence | The terminal reports actual admission using a local record, ticket or EIR when available. | Ask the terminal which action counts as admission and what it can share from its records. |
| Who follows up on a missing or late report | Operations asks the terminal to verify. The terminal files the confirmed passage using the original occurrence time. | Ask operations and the terminal when follow-up starts, what happens after a shift change, and how they handle delayed entry. |
| Who corrects and what readers see | A reporter at the originating organization and facility can append a correction with a reason. Operations can see both versions. | Ask both facilities whether the next shift can correct a report or whether supervisor approval is needed. |
| Which references may be retained | Reference tokens are optional. Documents and personal data stay off-chain. | Ask dispatch and both facilities which references can be shared and who may see them. |

During an operator review, ask the participant to walk the relevant steps with a redacted example. Record the date, role, facility type, observed behavior, and the decision it confirms or changes. Leave decisions outside the participant's remit pending. Keep personal identifiers and unredacted operational records out of this document.
