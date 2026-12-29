import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

export function HistoryValue({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState('')
  return <div className="history-value">
    <code>{value}</code>
    <button type="button" aria-label={`Copy ${label}`} title={`Copy ${label}`} onClick={async () => {
      try {
        await navigator.clipboard.writeText(value)
        setStatus('Copied')
      } catch { setStatus('Select the value to copy it manually.') }
    }}>{status === 'Copied' ? <Check/> : <Copy/>}</button>
    {status && <small role="status">{status}</small>}
  </div>
}
