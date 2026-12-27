import { useEffect, useState } from 'react'

export function ServiceStatus() {
  const [status, setStatus] = useState('Checking the local services.')

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function checkServices() {
      try {
        const response = await fetch('/api/health', { signal: controller.signal })
        if (response.status === 503) {
          const health: { status: string } = await response.json()
          setStatus(health.status === 'database unavailable' ? 'Database unavailable' : 'Chain unavailable')
          return
        }
        if (!response.ok) {
          setStatus('API unavailable')
          return
        }
        const health: { chainId: number; database: string } = await response.json()
        setStatus(Number.isSafeInteger(health.chainId) && health.database === 'ok'
          ? `Connected to chain ${health.chainId} and PostgreSQL` : 'Service status unavailable')
      } catch {
        if (!controller.signal.aborted) setStatus('API unavailable')
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(checkServices, 3000)
      }
    }

    void checkServices()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  return <span className="service" role="status"><i data-online={status.startsWith('Connected')}/>{status}</span>
}
