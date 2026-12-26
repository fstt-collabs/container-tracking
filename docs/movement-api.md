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

## Run the local demo

Follow the [registration setup](../README.md#register-a-container) for MSCU1234567. In the ignored host .env file keep the registry address, set MOVEMENT_DEMO=true and fill all five DEMO_*_TOKEN values from .env.example with distinct random strings. Generate each with `[guid]::NewGuid().ToString('N')` in PowerShell. Use plain unquoted values for this example. Duplicate or missing tokens prevent startup. These credentials are for local development only. Keep them out of source control, screenshots and web bundles.

Run `docker compose up -d --wait api`. An API restart can reset simulated finality. Repeat the README finality rounds through the registration receipt block if needed. Restarting Anvil clears its chain. PostgreSQL persists, so replaying an identical registration with the same registry, equipment ID and transaction hash can expose previous demo trips. Use a fresh container number for an isolated run.

Run these blocks in one PowerShell window from the repository root. Dispatch plans the move, the two reporters submit their own observed times and operations reads the trip. The API assigns the source and entry time.

```powershell
$base = 'http://127.0.0.1:5173/api'
$tokens = @{}
foreach ($line in Get-Content .env) {
    if ($line -match '^DEMO_([A-Z]+)_TOKEN=(.+)$') { $tokens[$Matches[1]] = $Matches[2] }
}
function Invoke-MovementDemo($role, $path, $payload) {
    $params = @{ Uri="$base/$path"; Headers=@{Authorization="Bearer "+$tokens[$role]} }
    if ($null -ne $payload) {
        $params.Method = 'Post'
        $params.ContentType = 'application/json'
        $params.Body = ConvertTo-Json $payload
    }
    Invoke-RestMethod @params
}
$id = (Invoke-MovementDemo OPS 'containers/search?number=mscu1234567').equipmentId
$before = Invoke-RestMethod "$base/containers/$id" | ConvertTo-Json -Depth 12
$trip = Invoke-MovementDemo DISPATCH movements @{
    equipmentId=$id; originId='north-depot'; destinationId='rail-terminal'; dispatchReference='DSP-021'
}
$reports = "movements/$($trip.id)/reports"
Invoke-MovementDemo DEPOT $reports @{kind='gate_out'; occurredAt='2026-12-15T08:18:00+01:00'}
Invoke-MovementDemo OPS "containers/$id/movements" | ConvertTo-Json -Depth 8
```

Check the new trip for awaiting_gate_in and a North Depot departure. A missing arrival leaves the physical location unknown. Now file the late admission and correct it from a second operator at the same terminal.

```powershell
$arrival = Invoke-MovementDemo TERMINAL $reports @{
    kind='gate_in'; occurredAt='2026-12-15T09:14:00+01:00'; evidenceReference='TRM-021-IN'
}
$path = "reports/$($arrival.id)/corrections"
$fix = @{occurredAt='2026-12-15T09:12:00+01:00'; evidenceReference='TRM-021-IN'; reason='Checked receipt'}
Invoke-MovementDemo SUPERVISOR $path $fix
Invoke-MovementDemo OPS "containers/$id/movements" | ConvertTo-Json -Depth 8
$after = Invoke-RestMethod "$base/containers/$id" | ConvertTo-Json -Depth 12
if ($before -cne $after) { throw 'Custody changed during demo' }
```

Expect gate_in_reported, three entries and an effective terminal time of 09:12 at UTC+01:00. The original 09:14 entry retains its own author and server time. Try `Invoke-MovementDemo DEPOT $path $fix` for 403 and `Invoke-MovementDemo TERMINAL $path $fix` for 409. Neither should add an entry. To run the PostgreSQL regression tests use the [integration test command](../README.md#check-and-stop) with `-count=1 -v` and check that the pending handover subtest runs.
