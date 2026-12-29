import { useRef, useState } from 'react'
import { FileCheck2, FilePlus2, FileText } from 'lucide-react'
import { Input } from './components/ui/input'

// The file stays in the browser. The submitted value is only the SHA-256 digest.
export function EvidenceHash({ expected }: { expected?: string }) {
  const [hash, setHash] = useState('')
  const [status, setStatus] = useState('')
  const [filename, setFilename] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const Icon = filename ? FileText : expected ? FileCheck2 : FilePlus2
  return <div className="file-field">
    {!expected && <label>Evidence SHA-256
      <Input name="evidence" required placeholder="0x…" pattern="0x[0-9a-fA-F]{64}" value={hash}
        onChange={e => {
          request.current++
          if (fileInput.current) fileInput.current.value = ''
          setFilename('')
          setHash(e.target.value)
          setStatus('')
        }}/>
    </label>}
    <label className="file-picker">
      <Icon size={20}/>
      <span>{filename || (expected ? 'Choose a file to verify' : 'Calculate from a file')}
        <small>{expected ? 'Compare SHA-256 locally' : 'Only the hash will be submitted'}</small>
      </span>
      <strong>{filename ? 'Change' : 'Choose file'}</strong>
      <input ref={fileInput} type="file" aria-label={expected ? 'Choose a file to verify' : 'Choose an evidence file'} onChange={async e => {
        const id = ++request.current
        const file = e.target.files?.[0]
        setFilename(file?.name ?? '')
        if (!expected) setHash('')
        if (!file) { setStatus(''); return }
        setStatus('Calculating SHA-256…')
        try {
          const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
          const digest = '0x' + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
          if (id !== request.current) return
          if (!expected) setHash(digest)
          setStatus(expected ? (expected.toLowerCase() === digest ? 'File matches recorded evidence.' : 'File does not match recorded evidence.') : 'SHA-256 calculated.')
        } catch {
          if (id === request.current) setStatus('Could not read this file. Choose another file and try again.')
        }
      }}/>
    </label>
    {status && <p role="status" data-error={status.startsWith('File does not') || status.startsWith('Could not')}>{status}</p>}
  </div>
}
