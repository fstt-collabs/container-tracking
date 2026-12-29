import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, Check, ClipboardList, Copy, Download, Link2, RefreshCw, Route, Share2, ShieldCheck } from 'lucide-react'
import { Badge } from './components/ui/badge'
import { Button } from './components/ui/button'
import { Card } from './components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu'
import { Input } from './components/ui/input'
import { Separator } from './components/ui/separator'
import { useDemo } from './DemoSession'
import { MovementPanel } from './MovementPanel'
import { CustodyHistory } from './CustodyHistory'
import { Freight } from './Freight'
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
      <DialogContent><DialogHeader icon={Link2}><DialogTitle>Copy tracking link</DialogTitle>
        <DialogDescription>Anyone viewing facility reports needs their own access.</DialogDescription></DialogHeader>
        <Input readOnly value={manual} onFocus={e => e.target.select()}/>
      </DialogContent>
    </Dialog>
  </>
}

function Overview({ trip }: { trip?: Trip }) {
  if (!trip) return null
  const { plan, departure, arrival } = trip
  const Mode = transport[plan.mode]
  return <Card className="overview" id="overview">
    <div className="overview-title"><h2><Route/>Journey overview</h2>
      <Badge variant="secondary"><Mode/>{plan.mode === 'sea' ? 'Sea freight' : plan.mode === 'rail' ? 'Rail' : 'Road'}</Badge>
    </div>
    <div className="stops">
      {[plan.origin, plan.destination].map((place, i) => {
        const report = i ? arrival[0] : departure[0]
        return <div key={place.id} className="stop" data-reported={!!report}>
          <div><span>{i ? 'Destination' : 'Origin'}</span><strong>{place.name}</strong></div>
          <div className="stop-date">
            <span>{i ? 'Gate-in' : 'Gate-out'}</span>
            <strong>{report ? new Date(report.occurredAt).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'Pending'}</strong>
          </div>
        </div>
      })}
    </div>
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

export function Tracking({ container, example, refresh, reportsRequest }: {
  container: CustodyHistoryView; example?: Journey; refresh?: () => void
  reportsRequest?: [boolean, (requested: boolean) => void]
}) {
  const { session, open, signingIn } = useDemo()
  const [reportsRequested, setReportsRequested] = reportsRequest ?? []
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
  useEffect(() => {
    if (!reportsRequested || signingIn || (session && !journey && !result.error)) return
    if (session) {
      const panel = document.getElementById('reports')
      panel?.focus({ preventScroll: true })
      panel?.scrollIntoView({ block: 'start' })
    }
    setReportsRequested?.(false)
  }, [reportsRequested, setReportsRequested, signingIn, session, journey, result.error])
  const trip = resolveTrip(journey?.trips ?? [], params).trip
  const lifecycle = container.lifecycle
  const port = portState(container)
  const status = port.status !== 'Registered' ? port.status : trip?.departure.length && !trip.arrival.length
    ? (sample ? 'In transit' : 'Awaiting gate-in') : trip?.arrival.length ? 'Gate-in reported' : 'Registered'
  const entries = trace(container, journey)
  const reports = !sample && <MovementPanel key="reports" container={container} journey={journey} failure={result.error}
    reload={reload} refreshContainer={refresh}/>
  const tripSelected = session && params.has('trip')
  return <>
    <div className="page-heading">
      <Freight/>
      <div className="grow min-w-0">
        <div className="flex flex-wrap gap-x-3 gap-y-1 items-center">
          <h1>{containerNumber(id) ?? short(id)}</h1>
          <Badge className="status" data-warn={port.blocked} data-closed={status === 'Cycle closed'}><i/>{status}</Badge>
        </div>
        <div className="subhead">
          {trip ? <>{trip.plan.origin.name} <ArrowRight size={15}/> {trip.plan.destination.name}
            <span>·</span>{trip.plan.tripReference ?? trip.plan.dispatchReference ?? `Trip #${trip.plan.id}`}</> : 'Container history'}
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
    {!sample && <div className="tracking-tools"><Finality compact/>
      <div className="ml-auto flex flex-wrap gap-2">
        {trip && <Button asChild variant="outline" size="sm" className="min-[801px]:hidden"><a href="#overview"><Route/>Journey overview</a></Button>}
        <Button variant="outline" size="sm" aria-controls="reports" onClick={() => {
          setReportsRequested?.(true)
          if (!session) open()
        }}><ClipboardList/>Facility reports</Button>
      </div>
    </div>}
    <div className="section-links">
      {sample && trip && <Button asChild variant="outline" size="sm"><a href="#overview"><Route/>Journey overview</a></Button>}
    </div>
    <div className="workspace">
      <div className="stack">
        {tripSelected && reports}
        <Timeline key={id} entries={entries} sample={sample} access={sample || journey ? 'ready' : !session ? 'restricted' : result.error ? 'error' : 'loading'}/>
        {!tripSelected && reports}
      </div>
      <aside className={port.stage ? 'stack port-sidebar' : 'stack'}>
        <Overview trip={trip}/>
        {!sample && <PortSummary container={container}/>}
        <Summary sample={sample} container={container} trip={trip}/>
        {!sample && <Card><CustodyHistory state={{ status: 'ready', container }}/></Card>}
      </aside>
    </div>
  </>
}
