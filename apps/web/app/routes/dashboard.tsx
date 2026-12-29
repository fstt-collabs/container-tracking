import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Anchor, ArrowLeftRight, ArrowUpRight, Building2, Clock3, Container, RefreshCw, TriangleAlert, Truck } from 'lucide-react'
import { Badge } from '../../src/components/ui/badge'
import { Card } from '../../src/components/ui/card'
import { Button } from '../../src/components/ui/button'
import { useDemo } from '../../src/DemoSession'
import { organizationRequest } from '../../src/OrganizationAccess'
import { Finality } from '../../src/Finality'
import { Pagination, usePages } from '../../src/Pagination'
import { loadCustodyHistory } from '../../src/load-custody-history'
import { containerNumber } from '../../src/movement-data'
import { loadTrips } from '../../src/movement-api'
import { tripPath } from '../../src/trip-link'
import type { Trip } from '../../src/checkpoints'
import { portState, terms, type Terms } from '../../src/port-state'

async function load(signal: AbortSignal) {
  const response = await fetch('/api/containers', { signal })
  if (!response.ok) throw new Error()
  const { containers, finalizedHeight }: { containers: {equipmentId: string}[]; finalizedHeight: number } = await response.json()
  const rows = []
  for (const { equipmentId: id } of containers) {
    signal.throwIfAborted()
    const result = await loadCustodyHistory(id, signal)
    if (result.status !== 'ready') throw new Error()
    const c = result.container
    const { cycle } = portState(c)
    let fees: Terms | undefined
    if (cycle) fees = await terms(id, cycle, signal).catch(() => undefined)
    rows.push({ ...portState(c, fees), id, fees,
      transfers: c.history.filter(e => e.type === 'acceptance').length })
  }
  return { rows, finalizedHeight }
}

function LocalTrips({ id }: { id: string }) {
  const { session } = useDemo()
  const [trips, setTrips] = useState<Trip[] | null>()
  useEffect(() => {
    if (!session?.account) return
    const controller = new AbortController()
    loadTrips(session, id, controller.signal)
      .then(value => { if (!controller.signal.aborted) setTrips(value) })
      .catch(() => { if (!controller.signal.aborted) setTrips(null) })
    return () => controller.abort()
  }, [session, id])
  if (!session?.account) return null
  if (trips === null) return <p className="hint">Local trips unavailable</p>
  const facility = session.account.facilityId
  return trips?.filter(t => !t.arrival.length).map(({plan, departure}) => {
    const action = facility === plan.origin.id && !departure.length ? 'Report gate-out' :
      facility === plan.destination.id ? 'Report gate-in' : departure.length ? 'Awaiting gate-in' : 'View trip'
    return <Link className="trip-action"
      key={plan.id} to={tripPath(id, plan.id)}>
      <Truck size={17}/><span>{plan.tripReference ?? plan.dispatchReference ?? `Trip #${plan.id}`} · {plan.origin.name} → {plan.destination.name}</span>
      <strong>{action} →</strong>
    </Link>
  })
}

function Organizations() {
  const { org, session } = useDemo()
  const [names, setNames] = useState<string[]>()
  useEffect(() => {
    let active = true
    if (session?.account?.role === 'admin') organizationRequest<Record<string, string>>('/directory', session.token)
      .then(data => { if (active) setNames(Object.values(data).sort()) }).catch(() => {})
    return () => { active = false }
  }, [session])
  return <Card><h2><Building2/>Organizations</h2>
    <p className="hint">{org ? `Hosted by ${org.name}` : 'No organization directory configured. Wallet addresses identify the parties in this registry.'}</p>
    {org && (names ? names.map(name => <strong key={name}>{name}</strong>) : <p className="hint">{session?.account
      ? 'Employee accounts and trip reports are managed locally.' : 'Sign in to see local trips alongside shared custody records.'}</p>)}
  </Card>
}

export default function Dashboard() {
  const { session } = useDemo()
  const [blockedOnly, setBlockedOnly] = useState(false)
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>()
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined)
    load(controller.signal).then(result => { if (!controller.signal.aborted) setData(result) })
      .catch(() => { if (!controller.signal.aborted) setData(null) })
    return () => controller.abort()
  }, [revision])
  const rows = data?.rows ?? []
  const dwell = rows.flatMap(({fees}) => fees?.receivedAt && fees.exitedAt ? [Number(fees.exitedAt) - Number(fees.receivedAt)] : [])
  const sum = (fn: (row: typeof rows[number]) => number) => rows.reduce((n, row) => n + fn(row), 0)
  const metrics = [
    { label: 'Containers', value: rows.length, icon: Container },
    { label: 'Handovers', value: sum(r => r.transfers), icon: ArrowLeftRight },
    { label: 'Open cases', value: sum(r => r.open.size), icon: TriangleAlert },
    { label: 'Avg. terminal stay', value: dwell.length ? `${Math.round(dwell.reduce((a, b) => a + b) / dwell.length / 60)} min` : '—', icon: Clock3 },
  ]
  const visible = rows.filter(r => !blockedOnly || r.blocked)
  const results = usePages(visible, 6, String(blockedOnly))
  return <>
    <div className="dashboard-heading">
      <div><h1>Operations dashboard</h1>
        <p className="subhead" role="status">{data ? `Shared registry · Finalized through block #${data.finalizedHeight}` :
          data === null ? 'Registry unavailable. Refresh to retry.' : 'Loading finalized records…'}</p></div>
      <Button variant="outline" aria-label="Refresh dashboard" disabled={data === undefined} onClick={() => setRevision(n => n + 1)}><RefreshCw className={data === undefined ? 'motion-safe:animate-spin' : ''}/><span>Refresh</span></Button>
    </div>
    <div className="metrics">
      {metrics.map(({label,value,icon: Icon}) => <Card key={label}>
        <Icon aria-hidden="true"/><span>{label}</span><strong>{data ? value : '—'}</strong>
      </Card>)}
    </div>
    <div className="workspace items-start">
      <Card className="operations">
        <div {...results.anchor} className="flex flex-wrap items-center justify-between gap-3">
          <h2><Anchor/>Port operations</h2>
          <div className="filters" role="group" aria-label="Filter containers">
            <button aria-pressed={!blockedOnly} onClick={() => setBlockedOnly(false)}>All {rows.length}</button>
            <button aria-pressed={blockedOnly} onClick={() => setBlockedOnly(true)}>Blocked {rows.filter(r => r.blocked).length}</button>
          </div>
        </div>
        {data && !visible.length && <p className="hint">{blockedOnly ? 'No blocked containers.' : 'No registrations yet.'}</p>}
        {results.items.map(r => <article key={r.id}>
          <Link className="operation-link" to={'/containers/' + r.id}>
            <strong>{containerNumber(r.id) ?? r.id.slice(0, 12)}</strong>
            <Badge className="status" data-warn={r.blocked} data-closed={r.status === 'Cycle closed'}><i/>{r.status}</Badge>
            <ArrowUpRight size={17}/>
          </Link>
          <p>{r.status === 'Cycle closed' ? 'Ready for reuse.' : r.next}</p>
          {r.cycle && !r.fees && <p className="hint">Fees unavailable</p>}
          {r.fees && (r.fees.demurrage !== '0' || r.fees.detention !== '0') && <div className="fees">
            <span>Demurrage · {r.fees.demurrage} units</span><span>Detention · {r.fees.detention} units</span>
          </div>}
          <LocalTrips key={session?.serial} id={r.id}/>
        </article>)}
        <Pagination label="Port operations" controls={results.controls}/>
      </Card>
      <aside className="stack"><Finality key={revision}/><Organizations key={session?.serial}/></aside>
    </div>
  </>
}
