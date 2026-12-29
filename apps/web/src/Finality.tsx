import { useEffect, useState } from 'react'
import { Activity, CircleCheck } from 'lucide-react'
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
  if (compact) return <p className="network-line"><Activity size={16}/>Network · Finalized block #{data.finalized.height}
    <span className="capitalize">{mode}</span></p>
  return <Card className="network">
    <h2><Activity/>Validator network</h2>
    <div className="certificate">
      <div>Finalized block <strong>#{data.finalized.height}</strong></div>
      <div><strong className="capitalize">{mode}</strong> · {voters.length} votes</div>
    </div>
    <p className="hint">{policy ? policy.requiredWeight ? `Required weight: ${policy.requiredWeight}` : `Required votes: ${policy.requiredVotes}` :
      cert?.votes ? 'Standalone validators' : 'Latest finality snapshot'}</p>
    {data.reputation && <p className="hint">Local simulator · Reputation out of 100</p>}
    <ul className="divide-y text-sm">{data.reputation?.map(v =>
      <li key={v.port} className="flex flex-wrap justify-between gap-2 py-3">
        <strong>{v.port}</strong><span>{(v.quarantinedThrough ?? 0) > data.finalized.height ? 'Quarantined' : !v.online ? 'Offline' :
          voters.includes(v.port) ? 'Voted' : 'Online'} · {v.score}/100</span>
      </li>) ?? voters.map(id => <li key={id} className="flex justify-between gap-2 py-2"><strong>{id}</strong>
        <span className="flex items-center gap-1.5 text-xs text-emerald-700"><CircleCheck size={14}/>Signature verified</span></li>)}</ul>
    {data.thresholds && <dl className="quorum">
      {(['routine','transfer','critical'] as const).map(key => <div key={key} data-current={key === mode}>
        <dt>{key}</dt><dd>{data.thresholds![key]} votes required</dd>
      </div>)}
    </dl>}
  </Card>
}
