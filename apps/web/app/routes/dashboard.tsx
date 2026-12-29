import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Anchor, Building2, RefreshCw } from 'lucide-react'
import { Card } from '../../src/components/ui/card'
import { Button } from '../../src/components/ui/button'
import { useDemo } from '../../src/DemoSession'
import { organizationRequest } from '../../src/OrganizationAccess'
import { Finality } from '../../src/Finality'
import { loadCustodyHistory } from '../../src/load-custody-history'
import { containerNumber } from '../../src/movement-data'
import { loadTrips } from '../../src/movement-api'
import { tripPath } from '../../src/trip-link'
import type { Trip } from '../../src/checkpoints'
import { deadline, portState, terms, type Terms } from '../../src/port-state'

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
    rows.push({ ...portState(c, fees), id, fees, custodian: c.custodian, owner: c.owner,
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
    return <Link className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 p-3 text-blue-900"
      key={plan.id} to={tripPath(id, plan.id)}>
      <span>{plan.dispatchReference ?? `Trip #${plan.id}`} · {plan.origin.name} → {plan.destination.name}</span>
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
  const { session, org } = useDemo()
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
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3 py-7">
      <div>{org && <p className="mb-1 text-sm font-semibold text-primary">{org.name}{session?.account && ` · ${session.account.role}`}</p>}
        <h1>Operations dashboard</h1><Link to="/containers" className="text-sm text-primary">Container registry →</Link></div>
      <Button variant="outline" onClick={() => setRevision(n => n + 1)}><RefreshCw/>Refresh dashboard</Button>
    </div>
    {data && <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
      {[['Containers', rows.length], ['Handovers', sum(r => r.transfers)], ['Open cases', sum(r => r.open.size)],
        ['Mean terminal stay', dwell.length ? `${Math.round(dwell.reduce((a, b) => a + b) / dwell.length / 60)} min` : '—']].map(([label, value]) =>
        <Card className="gap-1" key={label}><span className="hint">{label}</span><strong className="text-3xl tabular-nums text-primary">{value}</strong></Card>)}
    </div>}
    <div className="workspace">
      <Card><h2><Anchor/>Port operations</h2>
        {!data ? <p role="status">{data === null ? 'Registry unavailable. Refresh to retry.' : 'Loading finalized records…'}</p> :
          <p className="hint">Registry #{data.finalizedHeight} · Latest cycles · Stay measured from receipt to exit · All accepted handovers</p>}
        {data && !rows.length && <p>No registrations yet.</p>}
        {rows.map(r => <article key={r.id} className="grid gap-2 border-t pt-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <Link className="font-semibold text-primary" to={'/containers/' + r.id}>{containerNumber(r.id) ?? r.id.slice(0, 12)} →</Link>
            <span className={r.open.size ? 'font-semibold text-amber-800' : 'hint'}>{r.open.size} open / {r.incidents} total cases</span>
          </div>
          <LocalTrips key={session?.serial} id={r.id}/>
          <p>{r.next}</p>
          <p className="hint">Owner {r.owner.slice(0, 8)}… · Custodian {r.custodian.slice(0, 8)}… · {r.transfers} handovers</p>
          {r.cycle && (r.fees ? <div className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            {(['demurrage', 'detention'] as const).map(kind => <div key={kind}>
              <strong>{kind === 'demurrage' ? 'Demurrage' : 'Detention'} · {r.fees![kind]} units</strong>
              <p className="hint">Free until: {deadline(r.fees![`${kind}Deadline`])}</p>
            </div>)}
          </div> : <p>Fees unavailable</p>)}
        </article>)}
      </Card>
      <aside className="stack"><Finality key={revision}/><Organizations key={session?.serial}/></aside>
    </div>
  </>
}
