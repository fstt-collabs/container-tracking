import { useEffect, useState } from 'react'
import { Anchor, CircleCheck, CircleAlert, ArrowRight } from 'lucide-react'
import type { CustodyHistoryView } from './custody-history-data'
import { Card } from './components/ui/card'
import { custodyLabels } from './journey'
import { deadline, portState, terms, type Terms } from './port-state'

export function PortSummary({ container }: { container: CustodyHistoryView }) {
  const [fees, setFees] = useState<Terms | null>()
  const { cycle, stage, open, next, blocked } = portState(container, fees ?? undefined)
  useEffect(() => {
    setFees(undefined)
    if (!cycle) return
    const controller = new AbortController()
    terms(container.equipmentId, cycle, controller.signal)
      .then(t => { if (!controller.signal.aborted) setFees(t) })
      .catch(() => { if (!controller.signal.aborted) setFees(null) })
    return () => controller.abort()
  }, [container, cycle])
  const closed = stage?.type === 'port-cycle-closed'
  const Icon = blocked ? CircleAlert : closed ? CircleCheck : ArrowRight
  return <Card className="port-summary">
    <h2><Anchor/>{cycle ? `Port cycle #${cycle}` : 'Next step'}</h2>
    <div className="port-guidance" data-state={blocked ? 'blocked' : closed ? 'closed' : 'active'}>
      <Icon size={17}/><div>
      {stage && <strong>{custodyLabels[stage.type]}</strong>}
      {open.size > 0 && <p>Open cases: {[...open.keys()].map(id => `#${id}`).join(', ')}</p>}
      <p>{closed && !blocked ? 'Ready for reuse.' : next}</p></div>
    </div>
    {cycle && (fees ? <dl className="tariffs">
      {(['demurrage','detention'] as const).map(kind => <div key={kind}>
        <dt>{kind}</dt><dd>{fees[kind]} tariff units</dd>
        <dd>{fees[`${kind}Deadline`] ? `Free until ${deadline(fees[`${kind}Deadline`])}` : 'Free period has not started'}</dd>
      </div>)}
    </dl> : <p>{fees === null ? 'Fees unavailable at current finality.' : 'Loading finalized fees…'}</p>)}
  </Card>
}
