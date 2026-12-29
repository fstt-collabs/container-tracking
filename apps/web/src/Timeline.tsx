import { useMemo, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpWideNarrow, BadgeCheck, Boxes, ChevronDown, ClipboardCheck,
  Handshake, History, Link2, MapPin, PackageCheck, ShieldCheck, Ship, TrainFront, Truck, Wrench } from 'lucide-react'
import { Card } from './components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'
import { Button } from './components/ui/button'
import { Badge } from './components/ui/badge'
import type { Entry } from './journey'
import { displayTime } from './movement-data'
import { GateHistory } from './ReportVersions'
import { useDemo } from './DemoSession'
import { Skeleton } from './components/ui/skeleton'
import { EvidenceHash } from './EvidenceHash'

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
export const transport = { sea: Ship, rail: TrainFront, road: Truck }

function marker(row: Entry) {
  if (row.event) return ['acceptance', 'proposal'].includes(row.event.type) ? Handshake : ShieldCheck
  if (row.sharedGate) return MapPin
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
        <dt>Shared leg</dt><dd><code>{report.sharedLegId}</code></dd>
        <dt>Route</dt><dd>{report.originId} → {report.destinationId}</dd>
        <dt>Signature</dt><dd><code>{signature}</code></dd>
      </dl>
      <ul className="grid gap-1 pt-2">
        {[...report.versions].reverse().map(version => <li key={version.id}>{version.corrects ? `Correction to #${version.corrects}` : 'Original report'}:
          {' '}{displayTime(version.occurredAt)} (recorded {displayTime(version.recordedAt)})</li>)}
      </ul>
    </>
  }
  if (event) return <dl className="source">
    <dt>Block</dt><dd>#{event.blockNumber} · Log {event.logIndex}</dd>
    {event.party && event.type !== 'pickup-revoked' && <><dt>Party</dt><dd><code>{event.party}</code></dd></>}
    {event.port && <><dt>Port cycle</dt><dd>{event.port.cycle}</dd>
      {event.port.caseId && <><dt>Case</dt><dd>{event.port.caseId}</dd></>}
      <dt>Evidence SHA-256</dt><dd><code>{event.port.evidence}</code><EvidenceHash expected={event.port.evidence}/></dd></>}
    <dt>Transaction</dt><dd><code>{event.transactionHash}</code></dd>
  </dl>
  if (op) return <dl className="source">
    <dt>Occurred</dt><dd>{displayTime(op.occurredAt)}</dd>
    <dt>Recorded</dt><dd>{displayTime(op.recordedAt)}</dd>
    <dt>Source</dt><dd>{op.organizationId} · {op.authorId}</dd>
    {op.tripReference && <><dt>Trip</dt><dd>{op.tripReference}</dd></>}
    {op.details && <><dt>Details</dt><dd>{op.details}</dd></>}
    {op.evidenceReference && <><dt>Evidence</dt><dd>{op.evidenceReference}</dd></>}
  </dl>
  if (!trip) return null
  const { plan } = trip
  return <>
    <strong>#{plan.id} · {plan.origin.name} → {plan.destination.name}</strong>
    <p>{[plan.tripReference, plan.mode, plan.loadState, plan.dispatchReference].filter(Boolean).join(' · ')}</p>
    {versions ? <GateHistory versions={versions} name={row.subtitle} label={versions[0].kind === 'gate_in' ? 'Gate-in' : 'Gate-out'}/>
      : <p>Planned by {plan.plannedBy} · {plan.planningOrganizationId} · {displayTime(plan.plannedAt)}</p>}
  </>
}

function TimelineRow({ row, latest, sample }: { row: Entry; latest: boolean; sample: boolean }) {
  const Icon = marker(row)
  const gate = row.versions?.[0].kind
  const sea = sample && row.trip?.plan.mode === 'sea' && gate === 'gate_out'
  const title = sea ? 'Vessel departed' : sample && row.operation?.kind === 'loaded' ? 'Loaded onto vessel' : row.title
  const detail = sample && row.event?.type === 'acceptance' ? 'Valencia Terminal → Adriatic Shipping'
    : sample && row.event?.type === 'proposal' ? 'Valencia Terminal' : row.subtitle
  return <Collapsible className="event">
    <CollapsibleTrigger className="event-trigger group">
      <span className="event-time">{row.time
        ? <time dateTime={row.time}>{new Date(row.time).toISOString().slice(11, 16)}</time>
        : `#${row.event?.blockNumber}`}</span>
      <span className="event-symbol" data-category={row.category} data-first={latest} data-kind={row.operation?.kind ?? gate}>
        <Icon size={19}/>
      </span>
      <span className="event-info">
        <span className="event-title">{title}
          {latest && <Badge className="latest">Latest</Badge>}
          {row.event && <Badge className="finalized"><BadgeCheck/>Finalized</Badge>}
          {row.sharedGate && <Badge variant="secondary"><BadgeCheck/>Verified signature</Badge>}
          {(row.versions?.length ?? row.sharedGate?.report.versions.length ?? 0) > 1 && <Badge variant="secondary">Corrected</Badge>}
        </span>
        <span className="event-desc">{row.event ? <Link2/> : <MapPin/>}
          <span>{detail}{!sample && row.trip && ` · #${row.trip.plan.id}`}
            {!sample && (row.operation?.tripReference || row.trip?.plan.tripReference) &&
              ` · ${row.operation?.tripReference ?? row.trip?.plan.tripReference}`}</span>
        </span>
      </span>
      <ChevronDown size={17} className="chev group-data-[state=open]:rotate-180"/>
    </CollapsibleTrigger>
    <CollapsibleContent><div className="evidence"><Evidence row={row}/></div></CollapsibleContent>
  </Collapsible>
}

export function Timeline({ entries, sample, access }: {
  entries: Entry[]; sample: boolean; access: 'ready' | 'restricted' | 'loading' | 'error'
}) {
  const { open } = useDemo()
  const [category, setCategory] = useState('All events')
  const [ascending, setAscending] = useState(false)
  const sections = useMemo(() => {
    const groups = new Map<string, Entry[]>()
    for (const row of entries) {
      if (category !== 'All events' && category !== row.category) continue
      const day = row.time ? date.format(new Date(row.time)) : 'Finalized blocks'
      if (!groups.has(day)) groups.set(day, [])
      groups.get(day)!.push(row)
    }
    const days = Array.from(groups.keys()).filter(day => day !== 'Finalized blocks')
    if (ascending) days.reverse()
    if (groups.has('Finalized blocks')) days.push('Finalized blocks')
    return days.map(day => ({ day, rows: ascending ? groups.get(day)!.reverse() : groups.get(day)! }))
  }, [entries, category, ascending])
  return <Card className="timeline">
    <div className="flex items-center justify-between gap-2">
      <h2><History/>Timeline <span className="count">{sections.reduce((sum, group) => sum + group.rows.length, 0)}</span></h2>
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
      <span>Sign in or use demo access to include movements and milestones.</span>
      <Button size="sm" variant="outline" onClick={open}>Access reports</Button>
    </div>}
    {category !== 'Custody' && access === 'loading' && <Skeleton className="mt-4 h-14" aria-label="Loading reports"/>}
    {category !== 'Custody' && access === 'error' && <p className="timeline-access">Reports unavailable.
      <Button asChild size="sm" variant="outline"><a href="#reports">Review error</a></Button></p>}
    {!sections.length && (access === 'ready' || category === 'Custody') &&
      <p className="py-8 hint">{category === 'All events' ? 'No events yet.' : `No ${category.toLowerCase()} events yet.`}</p>}
    {sections.map(({ day, rows }) => <section className="day" key={day}>
      <h3>{day}{day !== 'Finalized blocks' && <span>UTC</span>}</h3>
      {rows.map(row => <TimelineRow key={row.id} row={row} latest={!!row.time && row === entries[0]} sample={sample}/>)}
    </section>)}
    </TabsContent>
    </Tabs>
  </Card>
}
