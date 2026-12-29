import { useEffect, useState } from 'react'
import type { CustodyHistoryView } from './custody-history-data'
import { Card } from './components/ui/card'
import { custodyLabels } from './journey'
import { deadline, portState, terms, type Terms } from './port-state'

export function PortSummary({ container }: { container: CustodyHistoryView }) {
  const [fees, setFees] = useState<Terms | null>()
  const { cycle, stage, open, next } = portState(container, fees ?? undefined)
  useEffect(() => {
    setFees(undefined)
    if (!cycle) return
    const controller = new AbortController()
    terms(container.equipmentId, cycle, controller.signal)
      .then(t => { if (!controller.signal.aborted) setFees(t) })
      .catch(() => { if (!controller.signal.aborted) setFees(null) })
    return () => controller.abort()
  }, [container, cycle])
  const blocked = open.size || container.lifecycle?.held || stage?.type === 'port-inspection-failed'
  return <Card className="port-summary">
    <div><h2>{cycle ? `Port cycle #${cycle}` : 'Next step'}</h2>
      {stage && <p className="hint">{custodyLabels[stage.type]}</p>}</div>
    <div className={'rounded-lg p-3 text-sm font-medium ' + (blocked ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900')}>
      {open.size > 0 && <p>Open cases: {[...open.keys()].map(id => `#${id}`).join(', ')}</p>}
      {next}
    </div>
    {cycle && (fees ? <dl className="source">
      <dt>Demurrage</dt><dd>{fees.demurrage} tariff units</dd>
      <dt>Free until</dt><dd>{deadline(fees.demurrageDeadline)}</dd>
      <dt>Detention</dt><dd>{fees.detention} tariff units</dd>
      <dt>Free until</dt><dd>{deadline(fees.detentionDeadline)}</dd>
    </dl> : <p>{fees === null ? 'Fees unavailable at current finality.' : 'Loading finalized fees…'}</p>)}
  </Card>
}
