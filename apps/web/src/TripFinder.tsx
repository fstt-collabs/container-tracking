import { useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { NativeSelect } from './components/ui/native-select'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/ui/input-group'
import { Badge } from './components/ui/badge'
import { Pagination, usePages } from './Pagination'
import type { Trip } from './checkpoints'
import { checkpointLabels, findTrips, type TripFilter } from './trip-search'

export function TripFinder({ trips, currentId, onSelect }: {
  trips: Trip[]
  currentId?: string
  onSelect: (id: string) => boolean
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<TripFilter>('all')
  const [open, setOpen] = useState(false)
  const matches = findTrips(trips, query, status)
  const results = usePages(matches, 5, `${status}:${query}`)

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline"><Search/>Find trip</Button></DialogTrigger>
    <DialogContent className="trip-finder">
      <DialogHeader icon={Search}>
        <DialogTitle>Find a trip</DialogTitle>
        <DialogDescription>Search by trip ID, reference, facility, mode or receipt.</DialogDescription>
      </DialogHeader>
      <InputGroup>
        <InputGroupInput type="search" aria-label="Search trips" placeholder="Search trips…" value={query} onChange={event => setQuery(event.target.value)}/>
        <InputGroupAddon><Search/></InputGroupAddon>
      </InputGroup>
      <label>Checkpoint status
        <NativeSelect value={status} onChange={event => setStatus(event.target.value as TripFilter)}>
          <option value="all">All checkpoints</option>
          {Object.entries(checkpointLabels).map(([key, label]) =>
            <option key={key} value={key}>{label}</option>)}
        </NativeSelect>
      </label>
      <div {...results.anchor} className="tools">
        <p role="status">{matches.length} of {trips.length} {trips.length === 1 ? 'trip' : 'trips'}</p>
        <Button variant="ghost" onClick={() => { setQuery(''); setStatus('all') }}>Clear filters</Button>
      </div>
      {!matches.length && <p>No matches. Try another reference or clear the filters.</p>}
      <ul>
        {results.items.map(({ plan, evidence }) => <li key={plan.id}>
          <Button variant="ghost" aria-current={plan.id === currentId ? 'true' : undefined}
            onClick={() => {
              if (currentId === plan.id || onSelect(plan.id)) setOpen(false)
            }}>
            <strong>#{plan.id} · {plan.dispatchReference ?? 'No dispatch reference'}</strong>
            {plan.id === currentId && <Badge variant="secondary">Selected</Badge>}
            {plan.tripReference && <span>{plan.tripReference}</span>}
            <span>{plan.origin.name} → {plan.destination.name}</span>
            <span>{plan.plannedAt.slice(0, 10)} · {checkpointLabels[plan.status]}</span>
            {evidence && <span>{evidence}</span>}
          </Button>
        </li>)}
      </ul>
      <Pagination label="Trips" controls={results.controls}/>
    </DialogContent>
  </Dialog>
}
