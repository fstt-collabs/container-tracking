import { useMemo, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpWideNarrow, BadgeCheck, Boxes, ChevronDown, ClipboardCheck,
  Anchor, CircleAlert, Container, FileCheck2, Handshake, History, MapPin, PackageCheck, ShieldCheck, Ship, TrainFront, Truck, Wrench } from 'lucide-react'
import { Card } from './components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'
import { Button } from './components/ui/button'
import { Badge } from './components/ui/badge'
import { eventParties, type Entry } from './journey'
import { displayTime } from './movement-data'
import { GateHistory } from './ReportVersions'
import { useDemo } from './DemoSession'
import { Skeleton } from './components/ui/skeleton'
import { EvidenceHash } from './EvidenceHash'
import { HistoryValue } from './HistoryValue'
import { Pagination, usePages } from './Pagination'

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
export const transport = { sea: Ship, rail: TrainFront, road: Truck }

function marker(row: Entry) {
  if (row.event) {
    switch (row.event.type) {
      case 'registration': return Container
      case 'proposal': case 'acceptance': return Handshake
      case 'vessel-arrived': return Ship
      case 'terminal-received': return Anchor
      case 'port-storage': return Boxes
      case 'port-inspection-passed': return ClipboardCheck
      case 'port-inspection-failed': case 'port-incident': case 'port-dispute': return CircleAlert
      case 'port-exit-authorized': return FileCheck2
      case 'port-exited': return Truck
      case 'port-delivered': case 'port-cycle-closed': return PackageCheck
      default: return ShieldCheck
    }
  }
  if (row.sharedGate) return MapPin
  if (row.operation?.kind === 'damage_reported') return CircleAlert
  if (row.trip) return row.versions?.[0]?.kind === 'gate_in' ? MapPin : transport[row.trip.plan.mode]
  if (row.operation?.kind === 'inspected') return ClipboardCheck
  if (row.operation?.kind.includes('maintenance')) return Wrench
  return row.operation?.kind === 'loaded' ? Boxes : PackageCheck
}

function Evidence({ row }: { row: Entry }) {
  const { operation: op, event, trip, versions } = row
  if (row.sharedGate) {
    const { report, signature } = row.sharedGate
    return <>
      <dl className="source">
        <dt>Attested by</dt><dd>{report.organizationId} · key {report.keyId}</dd>
        <dt>Shared leg</dt><dd><HistoryValue label="shared leg ID" value={report.sharedLegId}/></dd>
        <dt>Route</dt><dd>{report.originId} → {report.destinationId}</dd>
        <dt>Signature</dt><dd><HistoryValue label="signature" value={signature}/></dd>
      </dl>
      <ul className="grid gap-1 pt-2">
        {[...report.versions].reverse().map(version => <li key={version.id}>{version.corrects ? `Correction to #${version.corrects}` : 'Original report'}:
          {' '}{displayTime(version.occurredAt)} (recorded {displayTime(version.recordedAt)})</li>)}
      </ul>
    </>
  }
  if (event) return <>
    <dl className="block-facts">
      <div><dt>Block</dt><dd>#{event.blockNumber}</dd></div>
      <div><dt>Log index</dt><dd>{event.logIndex}</dd></div>
      {event.port && <div><dt>Port cycle</dt><dd>#{event.port.cycle}</dd></div>}
      {event.port?.caseId && <div><dt>Case</dt><dd>#{event.port.caseId}</dd></div>}
    </dl>
    <dl className="event-values">
      {eventParties(event).map(([label, address]) => <div key={label}>
        <dt>{label}</dt><dd><HistoryValue label={`${label.toLowerCase()} address`} value={address}/></dd>
      </div>)}
      <dt>Transaction hash</dt><dd><HistoryValue label="transaction hash" value={event.transactionHash}/></dd>
      {event.port && <><dt>Evidence · SHA-256</dt><dd><HistoryValue label="evidence hash" value={event.port.evidence}/></dd></>}
    </dl>
    {event.port && <details className="verify-file">
      <summary><ShieldCheck size={16}/>Verify a document<ChevronDown size={16}/></summary>
      <p>Only the hash is compared. The file stays on your device.</p>
      <EvidenceHash expected={event.port.evidence}/>
    </details>}
  </>
  if (op) return <dl className="source">
    <dt>Occurred</dt><dd>{displayTime(op.occurredAt)}</dd>
    <dt>Recorded</dt><dd>{displayTime(op.recordedAt)}</dd>
    <dt>Source</dt><dd>{op.organizationId} · {op.authorId}</dd>
    {op.tripReference && <><dt>Trip</dt><dd>{op.tripReference}</dd></>}
    {op.evidenceReference && <><dt>Evidence</dt><dd>{op.evidenceReference}</dd></>}
  </dl>
  if (!trip) return null
  const { plan } = trip
  return <>
    <dl className="source">
      <dt>Trip #{plan.id}</dt><dd>{plan.origin.name} → {plan.destination.name}</dd>
      <dt>Transport</dt><dd className="capitalize">{[plan.mode, plan.loadState].filter(Boolean).join(' · ')}</dd>
      {plan.tripReference && <><dt>Reference</dt><dd>{plan.tripReference}</dd></>}
      {plan.dispatchReference && <><dt>Dispatch</dt><dd>{plan.dispatchReference}</dd></>}
      {!versions && <><dt>Planned by</dt><dd>{plan.plannedBy} · {plan.planningOrganizationId}</dd>
        <dt>Planned at</dt><dd>{displayTime(plan.plannedAt)}</dd></>}
    </dl>
    {versions && <GateHistory versions={versions} name={row.subtitle} label={versions[0].kind === 'gate_in' ? 'Gate-in' : 'Gate-out'}/>}
  </>
}

function TimelineRow({ row, latest, sample }: { row: Entry; latest: boolean; sample: boolean }) {
  const { org } = useDemo()
  const Icon = marker(row)
  const gate = row.versions?.[0].kind
  const sea = sample && row.trip?.plan.mode === 'sea' && gate === 'gate_out'
  const title = sea ? 'Vessel departed' : sample && row.operation?.kind === 'loaded' ? 'Loaded onto vessel' : row.title
  const detail = sample && (row.event?.type === 'acceptance' || row.event?.type === 'proposal') ? 'Valencia Terminal → Adriatic Shipping'
    : row.operation && !row.operation.facilityId && row.operation.organizationId === org?.id ? org.name : row.subtitle
  const reference = row.operation?.tripReference ?? row.trip?.plan.tripReference ?? row.trip?.plan.dispatchReference
  const report = row.operation ?? row.versions?.[0]
  return <Collapsible className="event" data-undated={!row.time}>
    <CollapsibleTrigger className="event-trigger group">
      {row.time && <span className="event-time">
        <time dateTime={row.time}>{new Date(row.time).toISOString().slice(11, 16)}</time>
      </span>}
      <span className="event-symbol" data-category={row.category} data-first={latest} data-kind={row.operation?.kind ?? row.event?.type ?? gate}>
        <Icon size={19}/>
      </span>
      <span className="event-info">
        <span className="event-title">{title}
          {latest && <Badge className="latest">Latest</Badge>}
          {row.event && <Badge className="finalized"><BadgeCheck/>Finalized</Badge>}
          {row.sharedGate && <Badge variant="secondary"><BadgeCheck/>Verified signature</Badge>}
          {(row.versions?.length ?? row.sharedGate?.report.versions.length ?? 0) > 1 && <Badge variant="secondary">Corrected</Badge>}
        </span>
        <span className="event-desc">{!row.event && <MapPin/>}
          <span>{detail}{!sample && row.trip && !reference && ` · Trip #${row.trip.plan.id}`}
            {!sample && reference && ` · ${reference}`}</span>
        </span>
        {report?.details && <span className="event-note">
          <strong>{report.authorId}</strong>
          <span>{report.details}</span>
        </span>}
      </span>
      <ChevronDown size={17} className="chev group-data-[state=open]:rotate-180"/>
    </CollapsibleTrigger>
    <CollapsibleContent><div className="evidence"><Evidence row={row}/></div></CollapsibleContent>
  </Collapsible>
}

export function Timeline({ entries, sample, access }: {
  entries: Entry[]; sample: boolean; access: 'ready' | 'restricted' | 'loading' | 'error'
}) {
  const { open, org } = useDemo()
  const [category, setCategory] = useState('All events')
  const [ascending, setAscending] = useState(false)
  const filtered = useMemo(() => {
    const matches = entries.filter(row => category === 'All events' || category === row.category)
    // Undated chain events stay below the dated reports in either sort direction.
    return ascending ? matches.filter(r => r.time).reverse().concat(matches.filter(r => !r.time).reverse()) : matches
  }, [entries, category, ascending])
  const results = usePages(filtered, 8, `${category}:${ascending}:${access}`)
  const sections = new Map<string, Entry[]>()
  for (const row of results.items) {
    const day = row.time ? date.format(new Date(row.time)) : 'Registry history'
    if (!sections.has(day)) sections.set(day, [])
    sections.get(day)!.push(row)
  }
  return <Card className="timeline">
    <div {...results.anchor} className="flex items-center justify-between gap-2">
      <h2><History/>Timeline <span className="count">{filtered.length}</span></h2>
      <Button size="sm" variant="ghost" className="sort" onClick={() => setAscending(v => !v)}>
        {ascending ? <ArrowUpWideNarrow/> : <ArrowDownWideNarrow/>}{ascending ? 'Oldest first' : 'Newest first'}
      </Button>
    </div>
    <Tabs value={category} onValueChange={setCategory}>
      <TabsList variant="line" aria-label="Filter timeline">
        {['All events', 'Movement', 'Custody', 'Operations'].map(c => <TabsTrigger key={c} value={c}>{c}</TabsTrigger>)}
      </TabsList>
    <TabsContent value={category} key={category}>
    {category !== 'Custody' && access === 'restricted' && <div className="timeline-access">
      <span>{org ? `Sign in to see ${org.name} trips and reports.` : 'Use demo access to include movements and milestones.'}</span>
      <Button size="sm" variant="outline" onClick={open}>Access reports</Button>
    </div>}
    {category !== 'Custody' && access === 'loading' && <Skeleton className="mt-4 h-14" aria-label="Loading reports"/>}
    {category !== 'Custody' && access === 'error' && <p className="timeline-access">Reports unavailable.
      <Button asChild size="sm" variant="outline"><a href="#reports">Review error</a></Button></p>}
    {!sections.size && (access === 'ready' || category === 'Custody') &&
      <p className="py-8 hint">{category === 'All events' ? 'No events yet.' : `No ${category.toLowerCase()} events yet.`}</p>}
    {[...sections].map(([day, rows]) => <section className="day" key={day}>
      <h3>{day}{day !== 'Registry history' && <span>UTC</span>}</h3>
      {rows.map(row => <TimelineRow key={row.id} row={row} latest={!!row.time && row === entries[0]} sample={sample}/>)}
    </section>)}
    <Pagination label="Timeline" controls={results.controls}/>
    </TabsContent>
    </Tabs>
  </Card>
}
