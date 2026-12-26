import { useEffect, useState } from 'react'
import { useDemo } from './DemoSession'
import { loadTrips } from './movement-api'
import { validEquipment } from './movement-data'
import type { Trip } from './checkpoints'
import { MovementHistory } from './MovementHistory'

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
  const [trips, setTrips] = useState<Trip[]>()
  const [failure, setFailure] = useState('')
  const [selected, setSelected] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    loadTrips(session, equipmentId, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setTrips(result)
      setSelected(previous => previous || result[0]?.plan.id || '')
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

  if (failure) return <><p role="alert">{failure}</p><button onClick={reload}>Retry reports</button></>
  if (!trips) return <p role="status">Loading reports…</p>

  const trip = trips.find(t => t.plan.id === selected)
  return <>
    <div className="tools">
      {trips.length > 0 && <label>Road trip
        <select value={trip ? selected : ''} onChange={event => setSelected(event.target.value)}>
          {!trip && <option value="">Select another trip</option>}
          {trips.map(({ plan }) => <option key={plan.id} value={plan.id}>
            #{plan.id} · {plan.dispatchReference ?? 'No reference'} · {plan.origin.name} → {plan.destination.name} · {plan.plannedAt.slice(0, 10)}
          </option>)}
        </select>
      </label>}
      <button className="secondary" onClick={reload}>Refresh reports</button>
    </div>
    {selected && !trip && <p role="alert">The selected trip is no longer available. Check the registration before continuing.</p>}
    {!trips.length && <p>No road trips planned for this container.</p>}
    {trip && <MovementHistory key={selected} trip={trip}/>}
  </>
}
