# Creates one persistent demo trip. Run against an idle local Compose stack.
param(
    [string]$Number = 'MSCU1234567',
    [ValidateRange(1,65535)][int]$Port = 5173
)
$ErrorActionPreference = 'Stop'
$base = "http://127.0.0.1:$Port/api"
$tokens = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $PSScriptRoot '../.env')) {
    if ($line -match '^DEMO_([A-Z]+)_TOKEN=(\S+)$') {
        $tokens[$Matches[1]] = $Matches[2]
    }
}
foreach ($role in 'DISPATCH','DEPOT','TERMINAL','SUPERVISOR','OPS') {
    if (!$tokens[$role]) { throw "Missing local demo token for $role" }
}

function Invoke-GateCheck($Role, $Path, $Payload, [int]$Expected = 200) {
    $options = @{
        Uri = "$base/$Path"
        Headers = @{Authorization = "Bearer " + $tokens[$Role]}
        UseBasicParsing = $true
        MaximumRedirection = 0
        TimeoutSec = 20
    }
    if ($null -ne $Payload) {
        $options.Method = 'Post'
        $options.ContentType = 'application/json'
        $options.Body = ConvertTo-Json $Payload -Compress
    }
    try {
        $result = Invoke-WebRequest @options
    } catch {
        if ($Expected -ge 400 -and $_.Exception.Response -and
            [int]$_.Exception.Response.StatusCode -eq $Expected) { return }
        throw
    }
    if ([int]$result.StatusCode -ne $Expected) { throw "Expected $Expected for $Path" }
    $result.Content | ConvertFrom-Json
}

$encoded = [uri]::EscapeDataString($Number)
$id = (Invoke-GateCheck OPS "containers/search?number=$encoded").equipmentId
if ($id -notmatch '^0x[0-9a-f]{64}$') { throw 'Check the finalized registration and demo setup' }
$before = Invoke-GateCheck OPS "containers/$id" | ConvertTo-Json -Depth 12 -Compress
$plan = @{equipmentId=$id; originId='north-depot'; destinationId='rail-terminal'}
$trip = Invoke-GateCheck DISPATCH movements $plan 201
Write-Output "Created trip $($trip.id) for $Number"
if ($trip.status -ne 'planned' -or !$trip.plannedBy -or !$trip.plannedAt) { throw 'Missing plan details' }

function Get-CheckedTrip {
    $history = Invoke-GateCheck OPS "containers/$id/movements"
    $found = @($history.movements | Where-Object { $_.id -eq $trip.id })
    if ($found.Count -ne 1) { throw 'Expected exactly one matching trip' }
    $found[0]
}

$path = "movements/$($trip.id)/reports"
$out = @{kind='gate_out'; occurredAt='2026-12-15T08:18:00+01:00'}
$departure = Invoke-GateCheck DEPOT $path $out 201
$pending = Get-CheckedTrip
if ($pending.status -ne 'awaiting_gate_in' -or $pending.latestReportId -ne $departure.id) {
    throw 'Expected the depot as the last reported checkpoint'
}
$admission = @{kind='gate_in'; occurredAt='2026-12-15T09:14:00+01:00'; evidenceReference='TRM-021-IN'}
Invoke-GateCheck DEPOT $path $admission 403
$arrival = Invoke-GateCheck TERMINAL $path $admission 201
$revisionPath = "reports/$($arrival.id)/corrections"
$fix = @{occurredAt='2026-12-15T09:12:00+01:00'; reason='Checked receipt'}
Invoke-GateCheck OPS $revisionPath $fix 403
$revision = Invoke-GateCheck SUPERVISOR $revisionPath $fix 201
Invoke-GateCheck TERMINAL $revisionPath $fix 409

$final = Get-CheckedTrip
$after = Invoke-GateCheck OPS "containers/$id" | ConvertTo-Json -Depth 12 -Compress
if ($before -cne $after) { throw 'Finalized custody changed during the check' }
if ($final.status -ne 'gate_in_reported' -or $final.latestReportId -ne $revision.id -or
    $final.reports.Count -ne 3 -or $final.reports[1].id -ne $arrival.id -or
    $final.reports[2].correctsReportId -ne $arrival.id -or
    $final.reports[1].authorId -eq $final.reports[2].authorId) {
    throw 'Unexpected gate history or source attribution'
}
$final.reports | Select-Object id,kind,authorId,occurredAt,recordedAt,correctsReportId
Write-Output 'Passed. Both arrival versions remain visible and finalized custody is unchanged.'
