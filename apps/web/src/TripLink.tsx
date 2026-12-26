import { useState } from 'react'
import { tripPath } from './trip-link'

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
    <button className="quiet" type="button" onClick={copy}>Copy trip link</button>
    {status === 'copied' && <span role="status">Link copied for trip #{id}</span>}
    {status === 'manual' && <label>Copy this trip link
      <input type="text" readOnly value={url} onFocus={event => event.target.select()} />
    </label>}
  </div>
}
