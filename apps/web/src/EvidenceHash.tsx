import { useRef, useState } from 'react'
import { Input } from './components/ui/input'

// The file stays in the browser. The submitted value is only the SHA-256 digest.
export function EvidenceHash({ expected }: { expected?: string }) {
  const [hash, setHash] = useState('')
  const [status, setStatus] = useState('')
  const request = useRef(0)
  return <div className="grid gap-1">
    {!expected && <label>Evidence SHA-256
      <Input name="evidence" required placeholder="0x…" pattern="0x[0-9a-fA-F]{64}" value={hash}
        onChange={e => { request.current++; setHash(e.target.value); setStatus('') }}/>
    </label>}
    <label className="text-sm">{expected ? 'Verify a local file against this hash' : 'Or calculate the hash of a local file'}
      <Input type="file" onChange={async e => {
        const id = ++request.current
        const file = e.target.files?.[0]
        if (!file) { setStatus(''); return }
        if (!expected) setHash('')
        setStatus('Calculating SHA-256…')
        try {
          const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
          const digest = '0x' + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
          if (id !== request.current) return
          if (!expected) setHash(digest)
          setStatus(expected ? (expected.toLowerCase() === digest ? 'File matches recorded evidence.' : 'File does not match recorded evidence.') : '')
        } catch {
          if (id === request.current) setStatus('Unable to hash the file in this browser.')
        }
      }}/>
    </label>
    {status && <p role="status">{status}</p>}
  </div>
}
