import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, Container, CornerDownLeft, Search } from 'lucide-react'
import { Button } from './components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/ui/input-group'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './components/ui/command'
import { useDemo } from './DemoSession'
import { search } from './movement-api'
import { containerNumber, validEquipment } from './movement-data'

export function QuickSearch({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const [ids, setIds] = useState<string[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/containers', { signal: controller.signal })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(data => {
        const keys = data.containers.map((c: { equipmentId: string }) => c.equipmentId)
        if (!controller.signal.aborted) setIds(keys.filter(validEquipment))
      })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [])
  function go(path: string) {
    close()
    void navigate(path)
  }
  return <CommandDialog open onOpenChange={open => !open && close()} title="Find a container"
    description="Search by container number or equipment ID" className="palette">
    <CommandInput placeholder="Search by number or equipment ID…" className="pr-8"/>
    <CommandList>
      {error ? <p className="hint p-4">The registry is unavailable.</p>
        : !ids ? <p className="hint p-4">Loading registrations…</p>
        : !ids.length ? <p className="hint p-4">No finalized registrations yet.</p>
        : <><CommandEmpty>No matching containers.</CommandEmpty>
          <CommandGroup heading="Containers">
            {ids.map(id => <CommandItem key={id} value={id} keywords={[containerNumber(id) ?? '']}
              onSelect={() => go('/containers/' + id)}>
              <Container/><span className="font-medium">{containerNumber(id) ?? 'Container'}</span>
              {!containerNumber(id) && <code className="text-muted-foreground">{id.slice(0, 8)}…{id.slice(-4)}</code>}
              <CornerDownLeft className="ml-auto"/>
            </CommandItem>)}
          </CommandGroup></>}
    </CommandList>
    <Button variant="ghost" className="justify-between border-t rounded-none" onClick={() => go('/containers')}>View registry<ArrowRight/></Button>
  </CommandDialog>
}

export function ContainerSearch() {
  const { session } = useDemo()
  const navigate = useNavigate()
  const [status, setStatus] = useState({ loading: false, error: '' })
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    setStatus({ loading: false, error: '' })
    return () => active.current?.abort()
  }, [session])
  return <div>
    <form className="flex gap-2" onSubmit={async e => {
      e.preventDefault()
      active.current?.abort()
      const controller = new AbortController()
      active.current = controller
      const number = String(new FormData(e.currentTarget).get('number')).trim().toUpperCase()
      setStatus({ loading: true, error: '' })
      try {
        let id: string
        if (session) id = await search(session, number, controller.signal)
        else {
          const response = await fetch('/api/containers', { signal: controller.signal })
          if (!response.ok) throw new Error('Registry unavailable. Check the local services.')
          const { containers } = await response.json()
          const matches = containers.filter((c: { equipmentId: string }) =>
            validEquipment(c.equipmentId) && containerNumber(c.equipmentId)?.toUpperCase() === number)
          if (!matches.length) throw new Error('No registered container matches that number.')
          if (matches.length > 1) throw new Error('Multiple matches. Select the equipment ID in the registry.')
          id = matches[0].equipmentId
        }
        if (!controller.signal.aborted) {
          setStatus({ loading: false, error: '' })
          void navigate('/containers/' + id)
        }
      } catch (error) {
        if (!controller.signal.aborted) setStatus({ loading: false, error: (error as Error).message })
      }
    }}>
      <InputGroup className="rounded-lg">
        <InputGroupInput required type="search" name="number" aria-label="Container number" placeholder="Container no."
          onChange={() => { active.current?.abort(); setStatus({ loading: false, error: '' }) }}/>
        <InputGroupAddon><Search/></InputGroupAddon>
      </InputGroup>
      <Button disabled={status.loading}>{status.loading ? 'Searching…' : 'Search'}</Button>
    </form>
    {status.error && <p className="mt-3" role="alert">{status.error}</p>}
  </div>
}
