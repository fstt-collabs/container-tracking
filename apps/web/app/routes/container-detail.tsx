import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Tracking } from '../../src/Tracking'
import { useDemo } from '../../src/DemoSession'
import { loadCustodyHistory, type CustodyHistoryLoadResult } from '../../src/load-custody-history'
import { Button } from '../../src/components/ui/button'
import { Skeleton } from '../../src/components/ui/skeleton'

export default function ContainerDetailRoute() {
  const { equipmentId = '' } = useParams()
  return <Detail key={equipmentId} id={equipmentId}/>
}

function Detail({ id }: { id: string }) {
  const { session } = useDemo()
  // Sign-in remounts Tracking to clear private state. Preserve only the navigation request.
  const reports = useState(false)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<CustodyHistoryLoadResult>()
  useEffect(() => {
    const controller = new AbortController()
    loadCustodyHistory(id, controller.signal).then(next => {
      if (!controller.signal.aborted) setState(next)
    })
    return () => controller.abort()
  }, [id, revision])
  function refresh() {
    if (document.querySelector('[data-saving=true]') ||
      (document.querySelector('[data-dirty=true]') && !window.confirm('Discard unsaved changes?'))) return
    setState(undefined)
    setRevision(n => n + 1)
  }
  if (!state) return <Skeleton className="h-64 mt-8" aria-label="Loading container"/>
  if (state.status !== 'ready') return <div className="grid justify-items-start gap-4 py-12">
    <h1>{state.status === 'not-found' ? 'Container not found' : 'Could not load custody history'}</h1>
    {state.status === 'failure' && <><p role="alert">{state.message}</p><Button onClick={refresh}>Try again</Button></>}
    <Link to="/containers">Back to containers</Link>
  </div>
  return <Tracking key={session?.serial ?? 'public'} container={state.container} refresh={refresh} reportsRequest={reports}/>
}
