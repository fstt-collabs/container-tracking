import { useEffect, useRef, useState } from 'react'
import { useBlocker, useSearchParams } from 'react-router'
import { ClipboardList, RefreshCw } from 'lucide-react'
import { useDemo } from './DemoSession'
import { MovementHistory } from './MovementHistory'
import { MilestoneForm, PlanForm } from './PlanForm'
import { GateForm } from './GateForm'
import { TripFinder } from './TripFinder'
import { resolveTrip } from './trip-link'
import { TripLink } from './TripLink'
import { Card } from './components/ui/card'
import { Button } from './components/ui/button'
import { NativeSelect } from './components/ui/native-select'
import type { Journey } from './journey'
import { SharedGateExport, SharedGateImport } from './SharedGateReports'
import { AuthorityActions } from './AuthorityActions'
import type { CustodyHistoryView } from './custody-history-data'

const facilities = { DEPOT: 'north-depot', TERMINAL: 'rail-terminal', SUPERVISOR: 'rail-terminal', SEAPORT: 'sea-terminal' }
export function MovementPanel({ container, journey, failure, reload, refreshContainer }: {
  container: CustodyHistoryView; journey?: Journey; failure: string; reload: () => void; refreshContainer?: () => void
}) {
  const equipmentId = container.equipmentId
  const retired = container.lifecycle?.retired
  const { session, org, open } = useDemo()
  const [params, setParams] = useSearchParams()
  const [notice, setNotice] = useState('')
  const selectingSaved = useRef(false)
  const navigation = useBlocker(({ currentLocation, nextLocation }) => {
    if (selectingSaved.current) return false
    if (document.querySelector('[data-saving=true]')) return true
    return currentLocation.pathname !== nextLocation.pathname &&
      !!document.querySelector('[data-dirty=true]') && !window.confirm('Discard unsaved form changes?')
  })
  useEffect(() => {
    if (navigation.state === 'blocked') navigation.reset()
  }, [navigation])
  function saved(id: string, message: string) {
    if (id) {
      selectingSaved.current = true
      try { setParams({ trip: id }, { replace: true, preventScrollReset: true }) }
      finally { selectingSaved.current = false }
    }
    setNotice(message)
    reload()
  }
  function canDiscard() {
    if (document.querySelector('[data-saving=true]')) return false
    return !document.querySelector('[data-dirty=true]') || window.confirm('Discard unsaved form changes?')
  }
  function chooseTrip(id: string) {
    if (!canDiscard()) return false
    setNotice('')
    setParams(id ? { trip: id } : {}, { replace: true, preventScrollReset: true })
    return true
  }
  const trips = journey?.trips ?? []
  const { trip, error } = resolveTrip(trips, params)
  const role = session?.role
  const account = session?.account
  const dispatch = role === 'DISPATCH' || account?.role === 'dispatch'
  const site = account ? account.facilityId : role && role !== 'DISPATCH' && role !== 'OPS' ? facilities[role] : null
  const gate = site === trip?.plan.origin.id ? 'gate_out' : site === trip?.plan.destination.id ? 'gate_in' : null
  const sharePath = `/containers/${equipmentId}/shared-gates`
  return <Card id="reports" tabIndex={-1} aria-label="Facility reports"><section aria-label="Facility reports" className="reports">
    <h2><ClipboardList/>Facility reports</h2>
    {!session ? <><p className="hint">{org ? 'Sign in to see trips, milestones and reported checkpoints.' : 'Use demo access to see trips, milestones and reported checkpoints.'}</p>
      <Button variant="outline" onClick={open}>Access reports</Button></> :
      failure ? <><p role="alert">{failure}</p><Button onClick={reload}>Retry reports</Button></>
      : !journey ? <p role="status">Loading reports…</p> : <>
        {notice && <p role="status">{notice}</p>}
        {account?.role === 'adjudicator' && (org?.authorityWallet && !retired && refreshContainer
          ? <AuthorityActions container={container} access={session} wallet={org.authorityWallet} refresh={refreshContainer}/>
          : <p className="hint">{retired ? 'This container is retired.' : 'This organization has no port authority wallet configured.'}</p>)}
        <div className="tools">
          {!!trips.length && <>
            <NativeSelect aria-label={`${trip?.plan.mode === 'road' ? 'Road' : trip?.plan.mode ?? 'Choose'} trip`} value={trip?.plan.id ?? ''} onChange={e => chooseTrip(e.target.value)}>
              {!trip && <option value="">Select another trip</option>}
              {trips.map(({ plan }) => <option key={plan.id} value={plan.id}>
                #{plan.id} · {plan.mode} · {plan.tripReference ?? plan.dispatchReference ?? plan.plannedAt.slice(0, 10)}
              </option>)}
            </NativeSelect>
            <TripFinder trips={trips} currentId={trip?.plan.id} onSelect={chooseTrip}/>
          </>}
          <Button variant="outline" size="icon" aria-label="Refresh reports" onClick={() => {
            if (canDiscard()) { setNotice(''); reload() }
          }}><RefreshCw/></Button>
          {trip && <TripLink key={trip.plan.id} equipmentId={equipmentId} id={trip.plan.id}/>}
        </div>
        {error && <><p role="alert">{error}</p><Button onClick={() => chooseTrip('')}>Clear trip link</Button></>}
        {!trips.length && <p className="hint">No trips planned for this container.</p>}
        {!error && <div className="entries" key={trip?.plan.id}>
           {dispatch && !retired && <PlanForm access={session} equipmentId={equipmentId} facilities={journey.facilities} onSaved={saved} reload={reload}/>}
           {trip && gate && <GateForm access={session} trip={trip} kind={gate} onSaved={saved} reload={reload}/>}
           {(dispatch || site) && <MilestoneForm access={session} equipmentId={equipmentId} reference={trip?.plan.tripReference ?? trip?.plan.dispatchReference ?? undefined} onSaved={saved} reload={reload}/>}
           {account && (dispatch || account.role === 'admin') && <SharedGateImport access={session} path={sharePath} onSaved={saved} reload={reload}/>}
           {account && trip?.plan.sharedLegId && <>
              <details className="hint"><summary>Shared leg ID</summary><code className="break-all">{trip.plan.sharedLegId}</code></details>
             {(['gate_out', 'gate_in'] as const).map(kind => {
               const report = (kind === 'gate_out' ? trip.departure : trip.arrival)[0]
               return report?.organizationId === org?.id && (dispatch || account.role === 'admin' || gate === kind) &&
                 <SharedGateExport key={`${kind}-${report.id}`} access={session} path={`${sharePath}/${trip.plan.id}/${kind}`} kind={kind}/>
             })}
           </>}
        </div>}
        {trip && <MovementHistory trip={trip}/>}
      </>}
  </section></Card>
}
