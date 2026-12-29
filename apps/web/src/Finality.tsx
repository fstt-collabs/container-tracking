import { useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import { Card } from './components/ui/card'

type Status = {
  thresholds?: {routine: number; transfer: number; critical: number}
  finalized: { height: number }
  reputation?: {port: string; score: number; online: boolean; quarantinedThrough?: number}[]
  certificate?: {
    policy?: {mode: string; requiredVotes: number; requiredWeight?: number}
    candidate?: {mode: string}
    voters?: string[]
    votes?: {validator: string}[]
  }
}
export function Finality({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<Status | null>()
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/finality', { signal: controller.signal }).then(async r => {
      if (!r.ok) throw new Error()
      const status = await r.json()
      if (!Number.isSafeInteger(status?.finalized?.height)) throw new Error()
      if (!controller.signal.aborted) setData(status)
    }).catch(() => { if (!controller.signal.aborted) setData(null) })
    return () => controller.abort()
  }, [])
  if (!data) return <p className="hint">{data === null ? 'Finality unavailable' : 'Checking finality…'}</p>
  const cert = data.certificate
  const policy = cert?.policy
  const mode = policy?.mode || cert?.candidate?.mode || (cert ? 'standard' : 'genesis')
  const voters = cert?.voters ?? cert?.votes?.map(v => v.validator) ?? []
  const summary = <div className="flex flex-wrap items-center gap-2 text-xs">
    <span className={'rounded-full px-3 py-1 font-semibold capitalize ' + (mode === 'critical' ? 'bg-amber-100 text-amber-900' : 'bg-blue-50 text-blue-900')}>{mode}</span>
    Latest block #{data.finalized.height} · {voters.length} votes
  </div>
  if (compact) return summary
  return <Card>
    <h2><Activity/>Validator network</h2>
    {summary}
    <p className="hint">{policy ? policy.requiredWeight ? `Required weight: ${policy.requiredWeight}` : `Required votes: ${policy.requiredVotes}` :
      cert?.votes ? 'Standalone validators · Verified certificate signers' : 'Latest finality snapshot'}</p>
    {data.reputation && <p className="hint">Local simulator · Reputation out of 100</p>}
    {data.thresholds && <dl className="source">
      <dt>Routine</dt><dd>{data.thresholds.routine} votes required</dd>
      <dt>Transfer</dt><dd>{data.thresholds.transfer} votes required</dd>
      <dt>Critical</dt><dd>{data.thresholds.critical} votes required</dd>
    </dl>}
    <ul className="divide-y text-sm">{data.reputation?.map(v =>
      <li key={v.port} className="flex flex-wrap justify-between gap-2 py-3">
        <strong>{v.port}</strong><span>{(v.quarantinedThrough ?? 0) > data.finalized.height ? 'Quarantined' : !v.online ? 'Offline' :
          voters.includes(v.port) ? 'Voted' : 'Online'} · {v.score}/100</span>
      </li>) ?? voters.map(id => <li key={id} className="flex justify-between py-2"><strong>{id}</strong>
        <span className="text-emerald-700">Signature verified</span></li>)}</ul>
  </Card>
}
