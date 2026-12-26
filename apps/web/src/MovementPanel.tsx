import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useDemo } from './DemoSession'
import { loadTrips } from './movement-api'
import { validEquipment } from './movement-data'
import type { Trip } from './checkpoints'
import { MovementHistory } from './MovementHistory'
import { PlanForm } from './PlanForm'
import { GateForm } from './GateForm'
import { TripFinder } from './TripFinder'
import { resolveTrip } from './trip-link'
import { TripLink } from './TripLink'

export function MovementPanel({ equipmentId }: { equipmentId: string }) {
  const { session, open } = useDemo()
  if (!validEquipment(equipmentId)) return null
  return <section className="panel" aria-labelledby="movement-heading">
    <span className="eyebrow">Operations</span>
    <h2 id="movement-heading">Facility reports</h2>
    {session ? <Trips key={equipmentId + ':' + session.serial} equipmentId={equipmentId} session={session}/>
      : <><p>Enter demo access to view planned trips and reported checkpoints.</p>
        <button onClick={open}>Access reports</button></>}
  </section>
}

type Session = NonNullable<ReturnType<typeof useDemo>['session']>

function Trips({ equipmentId, session }: { equipmentId: string; session: Session }) {
  const [params, setParams] = useSearchParams()
  function select(id: string) {
    setParams(id ? { trip: id } : {}, { replace: true, preventScrollReset: true })
  }
  const [trips, setTrips] = useState<Trip[]>()
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    loadTrips(session, equipmentId, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setTrips(result)
    }).catch(error => {
      if (!controller.signal.aborted) setFailure(error.message)
    })
    return () => controller.abort()
  }, [equipmentId, session, refresh])

  function reload() {
    setFailure('')
    setTrips(undefined)
    setRefresh(n => n + 1)
  }

  function saved(id: string, message: string) {
    select(id)
    setNotice(message)
    reload()
  }

  function canDiscard() {
    if (document.querySelector('[data-saving="true"]')) {
      window.alert('Wait for the save to finish before changing or refreshing the trip.')
      return false
    }
    return !document.querySelector('[data-dirty="true"]') || window.confirm('Discard unsaved form changes?')
  }

  function chooseTrip(id: string) {
    if (!canDiscard()) return false
    setNotice('')
    select(id)
    return true
  }

  if (failure) return <><p role="alert">{notice && notice + ' Refresh failed. '}{failure}</p><button onClick={reload}>Retry reports</button></>
  if (!trips) return <p role="status">Loading reports…</p>

  const { trip, error } = resolveTrip(trips, params)
  const controls = { access: session, onSaved: saved, reload }
  const gate = session.role === 'DEPOT' ? 'gate_out'
    : session.role === 'TERMINAL' || session.role === 'SUPERVISOR' ? 'gate_in' : null
  return <>
    {notice && <p role="status">{notice}</p>}
    <div className="tools">
      {trips.length > 0 && <label>Road trip
        <select value={trip?.plan.id ?? ''} onChange={event => chooseTrip(event.target.value)}>
          {!trip && <option value="">Select another trip</option>}
          {trips.map(({ plan }) => <option key={plan.id} value={plan.id}>
            #{plan.id} · {plan.dispatchReference ?? plan.plannedAt.slice(0, 10)}
          </option>)}
        </select>
      </label>}
      {trips.length > 0 && <TripFinder trips={trips} currentId={trip?.plan.id} onSelect={chooseTrip}/>}
      <button className="secondary" onClick={() => {
        if (canDiscard()) { setNotice(''); reload() }
      }}>Refresh reports</button>
    </div>
    {error && <>
      <p role="alert">{error}</p>
      <button className="secondary" onClick={() => chooseTrip('')}>Clear trip link</button>
    </>}
    {trip && <TripLink key={trip.plan.id} equipmentId={equipmentId} id={trip.plan.id}/>}
    {!trips.length && <p>No road trips planned for this container.</p>}
    {session.role === 'DISPATCH' && !error && <PlanForm key={trip?.plan.id} {...controls} equipmentId={equipmentId}/>}
    {gate && trip && <GateForm key={'gate-' + trip.plan.id} {...controls} trip={trip} kind={gate}/>}
    {trip && <MovementHistory key={'history-' + trip.plan.id} trip={trip}/>}
  </>
}
