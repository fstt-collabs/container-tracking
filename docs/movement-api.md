# Road movement API

Use the [pilot workflow](depot-to-terminal-reporting.md) with the local API through Vite. Send a demo bearer token with every request here. The existing custody routes are unchanged.

| Request | JSON input | Success |
| --- | --- | --- |
| GET /api/containers/search?number=MSCU1234567 | none | 200 with containerNumber and equipmentId |
| POST /api/movements | equipmentId, originId, destinationId, optional dispatchReference | 201 with a movement |
| GET /api/containers/{equipmentId}/movements | none | 200 with a movements array, newest plan first |
| POST /api/movements/{id}/reports | kind, occurredAt, optional evidenceReference | 201 with a report |
| POST /api/reports/{id}/corrections | occurredAt, reason, optional evidenceReference | 201 with the new version |

Search trims spaces and ignores case. Use the returned equipmentId for the existing /containers/{equipmentId} detail link. Show each trip separately using its id, even when dispatch references repeat. For this pilot the origin is north-depot and the destination is rail-terminal.

## Example for the container page

A new movement has status planned, no reports and null checkpoint IDs. A departure alone changes status to awaiting_gate_in. Arrival takes precedence even if departure is entered later. Read the effective version by ID. Follow correctsReportId backwards for the audit trail. Times use RFC 3339. The entry clock belongs to the server.

```json
{
  "movements": [{
    "id":"42", "equipmentId":"0x4d53435531323334353637000000000000000000000000000000000000000000",
    "mode":"road", "dispatchReference":"DSP-021",
    "origin":{"id":"north-depot","name":"North Depot"},
    "destination":{"id":"rail-terminal","name":"Rail Terminal"},
    "status":"gate_in_reported", "latestReportId":"73",
    "effectiveGateOutId":null, "effectiveGateInId":"73",
    "reports":[
      {"id":"72","movementId":"42","kind":"gate_in","occurredAt":"2026-12-15T09:14:00+01:00",
       "recordedAt":"2026-12-15T12:40:00+01:00","facilityId":"rail-terminal","organizationId":"terminal-org",
       "authorId":"terminal-1","evidenceReference":"TRM-021-IN","correctsReportId":null,"reason":null},
      {"id":"73","movementId":"42","kind":"gate_in","occurredAt":"2026-12-15T09:12:00+01:00",
       "recordedAt":"2026-12-15T13:05:00+01:00","facilityId":"rail-terminal","organizationId":"terminal-org",
       "authorId":"terminal-2","evidenceReference":"TRM-021-IN","correctsReportId":"72","reason":"Checked receipt"}
    ]
  }]
}
```

Errors carry code and message. Handle 400 invalid input, 401 missing or invalid token, 403 wrong role or endpoint, 404 missing record, 409 ambiguous number, duplicate gate or stale revision, and 503 unavailable dependencies. For a stale revision reload before correcting the effective report. Keep custody events in block and log order on a separate timeline.
