import { useRef, useState } from 'react'
import type { Trip } from './checkpoints'
import { checkpointLabels, findTrips, type TripFilter } from './trip-search'

export function TripFinder({ trips, currentId, onSelect }: {
  trips: Trip[]
  currentId?: string
  onSelect: (id: string) => boolean
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<TripFilter>('all')
  const dialog = useRef<HTMLDialogElement>(null)
  const matches = findTrips(trips, query, status)

  return <>
    <button className="secondary" onClick={() => dialog.current?.showModal()}>Find trip</button>
    <dialog className="trip-finder" ref={dialog} aria-labelledby="finder-title">
      <div className="tools">
        <h2 id="finder-title">Find a road trip</h2>
        <button className="quiet" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <label>Trip ID, dispatch reference, facility or receipt
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label>Checkpoint status
        <select value={status} onChange={event => setStatus(event.target.value as TripFilter)}>
          <option value="all">All checkpoints</option>
          {Object.entries(checkpointLabels).map(([key, label]) =>
            <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div className="tools">
        <p role="status">{matches.length} of {trips.length} trips</p>
        <button className="quiet" onClick={() => { setQuery(''); setStatus('all') }}>Clear filters</button>
      </div>
      {!matches.length && <p>No matches. Try another reference or clear the filters.</p>}
      <ul>
        {matches.map(({ plan, evidence }) => <li key={plan.id}>
          <button className="secondary" aria-current={plan.id === currentId ? 'true' : undefined}
            onClick={() => {
              if (currentId === plan.id || onSelect(plan.id)) dialog.current?.close()
            }}>
            <strong>#{plan.id} · {plan.dispatchReference ?? 'No dispatch reference'}</strong>
            {plan.id === currentId && <span className="badge">Selected</span>}
            <span>{plan.origin.name} → {plan.destination.name}</span>
            <span>{plan.plannedAt.slice(0, 10)} · {checkpointLabels[plan.status]}</span>
            {evidence && <span>{evidence}</span>}
          </button>
        </li>)}
      </ul>
    </dialog>
  </>
}
