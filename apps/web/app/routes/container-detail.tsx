import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { CustodyHistory } from '../../src/CustodyHistory'
import { loadCustodyHistory, type CustodyHistoryLoadResult } from '../../src/load-custody-history'

export default function ContainerDetailRoute() {
  const { equipmentId = '' } = useParams()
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
  }, [equipmentId])

  const state = result.equipmentId === equipmentId ? result.state : { status: 'loading' as const }
  return <><p><Link to="/containers">Back to containers</Link></p><CustodyHistory state={state} /></>
}
