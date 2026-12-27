import { useState } from 'react'
import { tripPath } from './trip-link'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Link2 } from 'lucide-react'

export function TripLink({ equipmentId, id }: { equipmentId: string; id: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready')
  const url = new URL(tripPath(equipmentId, id), window.location.origin).href

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setStatus('copied')
    } catch {
      setStatus('manual')
    }
  }

  return <div className="trip-link">
    <Button variant="ghost" type="button" onClick={copy}><Link2/>Copy trip link</Button>
    {status === 'copied' && <span role="status">Link copied for trip #{id}</span>}
    {status === 'manual' && <label>Copy this trip link
      <Input type="text" readOnly value={url} onFocus={event => event.target.select()} />
    </label>}
  </div>
}
