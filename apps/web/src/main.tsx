import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Containers } from './Containers'

function App() {
  const [status, setStatus] = useState('Checking the local services…')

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
        const health: { chainId: number } = await response.json()
        setStatus(`Connected to chain ${health.chainId} and PostgreSQL`)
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

  return (
    <main>
      <h1>Container Tracking</h1>
      <p role="status">{status}</p>
      <Containers />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
