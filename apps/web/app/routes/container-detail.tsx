import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { CustodyHistory } from '../../src/CustodyHistory'
import { MovementPanel } from '../../src/MovementPanel'
import { containerNumber } from '../../src/movement-data'
import { loadCustodyHistory, type CustodyHistoryLoadResult } from '../../src/load-custody-history'

export default function ContainerDetailRoute() {
  const { equipmentId = '' } = useParams()
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<{ equipmentId: string; state:
    | { status: 'loading' }
    | CustodyHistoryLoadResult
  }>({ equipmentId, state: { status: 'loading' } })

  useEffect(() => {
    const controller = new AbortController()
    setResult({ equipmentId, state: { status: 'loading' } })
    async function load() {
      const state = await loadCustodyHistory(equipmentId, controller.signal)
      if (!controller.signal.aborted) setResult({ equipmentId, state })
    }
    void load()
    return () => controller.abort()
  }, [equipmentId, refresh])

  const state = result.equipmentId === equipmentId ? result.state : { status: 'loading' as const }
  return <>
    <Link className="back" to="/containers">← Back to containers</Link>
    <div className="detail-title">
      <span className="eyebrow">Container history</span>
      <h2>{containerNumber(equipmentId) ?? 'Equipment detail'}</h2>
      <code>{equipmentId}</code>
    </div>
    <div className="columns">
      <MovementPanel equipmentId={equipmentId} />
      <div className="panel chain">
        <span className="eyebrow">Blockchain</span>
        <CustodyHistory state={state} />
        {state.status !== 'loading' && <button className="secondary" onClick={() => setRefresh(n => n + 1)}>Refresh custody</button>}
      </div>
    </div>
  </>
}
