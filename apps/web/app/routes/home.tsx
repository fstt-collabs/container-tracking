import { Navigate, useSearchParams } from 'react-router'
import { useEffect, useState } from 'react'
import { sampleContainer, sampleJourney } from '../../src/example'
import { Tracking } from '../../src/Tracking'
import { Skeleton } from '../../src/components/ui/skeleton'

export default function Home() {
  const [params] = useSearchParams()
  const example = params.get('example') === '1'
  const [registered, setRegistered] = useState<boolean>()
  useEffect(() => {
    if (example) return
    const controller = new AbortController()
    fetch('/api/containers', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!controller.signal.aborted) setRegistered(!!data?.containers?.length) })
      .catch(() => { if (!controller.signal.aborted) setRegistered(false) })
    return () => controller.abort()
  }, [example])
  if (!example && registered === undefined) return <Skeleton className="mt-10 h-60"/>
  if (!example && registered) return <Navigate to="/containers" replace />
  return <Tracking container={sampleContainer} example={sampleJourney}/>
}
