import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, Check, Copy, Download, Expand, Link2, MapPin, RefreshCw, Route, Share2, ShieldCheck, Warehouse } from 'lucide-react'
import { Badge } from './components/ui/badge'
import { Button } from './components/ui/button'
import { Card } from './components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu'
import { Input } from './components/ui/input'
import { Separator } from './components/ui/separator'
import { useDemo } from './DemoSession'
import { MovementPanel } from './MovementPanel'
import { CustodyHistory } from './CustodyHistory'
import { Freight, RouteMap } from './Freight'
import { Timeline, transport } from './Timeline'
import { WalletActions } from './WalletActions'
import { PortSummary } from './PortSummary'
import { Credits } from './Credits'
import { Finality } from './Finality'
import { portState } from './port-state'
import { containerNumber } from './movement-data'
import { loadJourney, trace, type Journey } from './journey'
import { resolveTrip } from './trip-link'
import type { Trip } from './checkpoints'
import type { CustodyHistoryView } from './custody-history-data'

function Share({ sample, data }: { sample: boolean; data: { container: CustodyHistoryView; journey?: Journey } }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState('')
  async function copy() {
    const url = sample ? new URL('/?example=1', location.origin).href : location.href
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { setManual(url) }
  }
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ sample, ...data }, null, 2)], { type: 'application/json' }))
    a.download = `${sample ? 'sample-' : ''}${containerNumber(data.container.equipmentId) ?? 'container'}-history.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant={sample ? 'default' : 'outline'}>
        {copied ? <><Check/>Copied</> : <><Share2/>Share</>}
      </Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={copy}><Link2/>Copy tracking link</DropdownMenuItem>
        <DropdownMenuItem onSelect={download}><Download/>Export visible history (JSON)</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={!!manual} onOpenChange={() => setManual('')}>
      <DialogContent><DialogHeader><DialogTitle>Copy tracking link</DialogTitle>
        <DialogDescription>Anyone viewing facility reports needs their own access.</DialogDescription></DialogHeader>
        <Input readOnly value={manual} onFocus={e => e.target.select()}/>
      </DialogContent>
    </Dialog>
  </>
}

function Overview({ trip, sample }: { trip?: Trip; sample: boolean }) {
  if (!trip) return null
  const { plan, departure, arrival } = trip
  const Mode = transport[plan.mode]
  return <Card className="overview" id="overview">
    <div className="overview-title"><h2><Route/>Journey overview</h2>
      <Badge variant="secondary"><Mode/>{plan.mode === 'sea' ? 'Sea freight' : plan.mode === 'rail' ? 'Rail' : 'Road'}</Badge>
    </div>
    {sample ? <Dialog>
      <DialogTrigger className="map-button" aria-label="Expand illustrative route map"><RouteMap/><span><Expand size={15}/></span></DialogTrigger>
      <DialogContent className="sm:max-w-3xl"><DialogHeader><DialogTitle>Valencia → Genoa</DialogTitle>
        <DialogDescription>Sample route. The ship symbol represents sea transport, not a live position.</DialogDescription></DialogHeader><RouteMap/></DialogContent>
    </Dialog> : <div className="route-diagram" role="img" aria-label={`${plan.mode} leg from ${plan.origin.name} to ${plan.destination.name}`}>
      <span data-done={!!departure.length}><Warehouse/></span><i/>
      <span className="mode"><Mode/></span><i/><span data-done={!!arrival.length}><MapPin/></span>
    </div>}
    <div className="stops">
      {[plan.origin, plan.destination].map((place, i) => {
        const report = i ? arrival[0] : departure[0]
        return <div key={place.id} className="stop" data-reported={!!report}>
          <i/><div><span>{i ? 'Destination' : 'Origin'}</span><strong>{place.name}</strong></div>
          <div className="stop-date">
            <span>{i ? 'Gate-in' : 'Gate-out'}</span>
            <strong>{report ? new Date(report.occurredAt).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'Pending'}</strong>
          </div>
        </div>
      })}
    </div>
    {!sample && <Button variant="outline" asChild><a href="#reports">Manage trip #{plan.id}<ArrowRight/></a></Button>}
  </Card>
}

function Summary({ container, sample, trip }: { container: CustodyHistoryView; sample: boolean; trip?: Trip }) {
  const [copied, setCopied] = useState(false)
  const [showId, setShowId] = useState(false)
  const latest = trip?.arrival.length ? trip.plan.destination : trip?.departure.length ? trip.plan.origin : null
  return <Card className="summary">
    <h2><ShieldCheck/>Container details</h2>
    <dl>
      <dt>Owner</dt><dd>{sample ? 'Iberia Logistics' : short(container.owner)}</dd>
      <dt>Custodian</dt><dd>{sample ? 'Adriatic Shipping' : short(container.custodian)}</dd>
      {latest && <><dt>Last checkpoint</dt><dd>{latest.name.split(',')[0]}</dd></>}
      {trip?.plan.loadState && <><dt>Load state</dt><dd className="capitalize">{trip.plan.loadState}</dd></>}
      {container.pendingRecipient && <><dt>Pending handover</dt><dd>{short(container.pendingRecipient)}</dd></>}
      {container.lifecycle?.pickupParty && <><dt>Pickup party</dt><dd>{short(container.lifecycle.pickupParty)}</dd></>}
    </dl>
    <Separator/>
    <div className="flex justify-between items-center text-muted-foreground"><span>Equipment ID</span>
      <div className="flex items-center gap-1"><button className="font-mono" onClick={() => setShowId(v => !v)}>{short(container.equipmentId)}</button>
        <Button variant="ghost" size="icon-xs" aria-label="Copy equipment ID" onClick={async () => {
          try { await navigator.clipboard.writeText(container.equipmentId); setCopied(true); setTimeout(() => setCopied(false), 2000) }
          catch { setShowId(true) }
        }}>{copied ? <Check/> : <Copy/>}</Button></div>
    </div>
    {showId && <code>{container.equipmentId}</code>}
  </Card>
}
function short(value: string) { return value.slice(0, 6) + '…' + value.slice(-4) }

export function Tracking({ container, example, refresh }: {
  container: CustodyHistoryView; example?: Journey; refresh?: () => void
}) {
  const { session } = useDemo()
  const [revision, setRevision] = useState(0)
  const [loaded, setResult] = useState<{ key?: string; journey?: Journey; error: string }>({ error: '' })
  const [params] = useSearchParams()
  const sample = !!example
  const id = container.equipmentId
  const key = `${id}:${session?.serial ?? ''}`
  const result = session && loaded.key === key ? loaded : { error: '' }
  useEffect(() => {
    if (sample || !session) return
    const controller = new AbortController()
    loadJourney(session, id, controller.signal).then(journey => {
      if (!controller.signal.aborted) setResult({ key, journey, error: '' })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: error.message })
    })
    return () => controller.abort()
  }, [id, key, session, sample, revision])
  function reload() { setResult({ error: '' }); setRevision(n => n + 1) }
  const journey = example ?? result.journey
  const trip = resolveTrip(journey?.trips ?? [], params).trip
  const lifecycle = container.lifecycle
  const port = portState(container)
  const status = lifecycle?.retired ? 'Retired' : lifecycle?.held ? 'On hold' : port.open.size ? 'Case open' :
    port.stage?.type === 'port-cycle-closed' ? 'Cycle closed' : port.stage ? 'Port cycle active' : trip?.departure.length && !trip.arrival.length
    ? (sample ? 'In transit' : 'Awaiting gate-in') : trip?.arrival.length ? 'Gate-in reported' : 'Registered'
  const entries = trace(container, journey)
  return <>
    <div className="page-heading">
      <Freight/>
      <div className="grow min-w-0">
        <div className="flex flex-wrap gap-x-3 gap-y-1 items-center">
          <h1>{containerNumber(id) ?? short(id)}</h1>
          <Badge className="status" data-warn={!!(lifecycle?.retired || lifecycle?.held || port.open.size)}><i/>{status}</Badge>
        </div>
        <div className="subhead">
          {trip ? <><MapPin size={15}/>{trip.plan.origin.name.replace('Port of ', '').split(',')[0]} <ArrowRight size={15}/> {trip.plan.destination.name.replace('Port of ', '').split(',')[0]}
            <span>·</span>{trip.plan.tripReference ?? `Trip #${trip.plan.id}`}</> : 'Container history'}
          {sample && <><span>·</span>Sample journey</>}
        </div>
      </div>
      <div className="page-actions">
        {sample ? <Button asChild variant="outline"><Link to="/containers">View registry<ArrowRight/></Link></Button>
          : <Button variant="outline" size="icon" aria-label="Refresh container" onClick={refresh}><RefreshCw/></Button>}
        <Share data={{ container, journey }} sample={sample}/>
        {!sample && <Credits id={id}/>}
        {!sample && <WalletActions container={container} onFinalized={() => refresh?.()}/>}
      </div>
    </div>
    {!sample && <div className="mb-5 flex flex-wrap items-center gap-3"><Link className="text-sm text-primary" to="/dashboard">Dashboard</Link><Finality compact/>
      <Button asChild variant="outline" size="sm" className="ml-auto"><a href="#reports">Facility reports<ArrowRight/></a></Button>
    </div>}
    <div className="section-links">
      {trip && <Button asChild variant="outline" size="sm"><a href="#overview"><Route/>Journey overview</a></Button>}
    </div>
    <div className="workspace">
      <div className="stack">
        <Timeline entries={entries} sample={sample} access={sample || journey ? 'ready' : !session ? 'restricted' : result.error ? 'error' : 'loading'}/>
        {!sample && <MovementPanel equipmentId={id} journey={journey} failure={result.error} reload={reload} retired={!!lifecycle?.retired}/>}
      </div>
      <aside className={port.stage ? 'stack port-sidebar' : 'stack'}>
        <Overview trip={trip} sample={sample}/>
        {!sample && <PortSummary container={container}/>}
        <Summary sample={sample} container={container} trip={trip}/>
        {!sample && <Card><CustodyHistory state={{ status: 'ready', container }}/></Card>}
      </aside>
    </div>
  </>
}
