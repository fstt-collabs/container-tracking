import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { CustodyHistory } from '../../src/CustodyHistory'
import { parseCustodyHistoryResponse, type CustodyHistoryView } from '../../src/custody-history-data'

export default function ContainerDetailRoute() {
  const { equipmentId = '' } = useParams()
  const [result, setResult] = useState<{ equipmentId: string; state:
    | { status: 'loading' }
    | { status: 'not-found' }
    | { status: 'failure'; message: string }
    | { status: 'ready'; container: CustodyHistoryView }
  }>({ equipmentId, state: { status: 'loading' } })

  useEffect(() => {
    const controller = new AbortController()
    setResult({ equipmentId, state: { status: 'loading' } })
    async function load() {
      try {
        const response = await fetch(`/api/containers/${encodeURIComponent(equipmentId)}`, { signal: controller.signal })
        if (response.status === 404) {
          setResult({ equipmentId, state: { status: 'not-found' } })
          return
        }
        if (!response.ok) throw new Error(`Request failed (${response.status})`)
        const responseBody: unknown = await response.json()
        const container = parseCustodyHistoryResponse(responseBody, equipmentId)
        if (!container) {
          throw new Error('The server returned an invalid custody history')
        }
        setResult({ equipmentId, state: { status: 'ready', container } })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ equipmentId, state: { status: 'failure', message: error instanceof Error ? error.message : 'Request failed' } })
      }
    }
    void load()
    return () => controller.abort()
  }, [equipmentId])

  const state = result.equipmentId === equipmentId ? result.state : { status: 'loading' as const }
  return <><p><Link to="/containers">Back to containers</Link></p><CustodyHistory state={state} /></>
}
