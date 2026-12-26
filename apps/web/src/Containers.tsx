import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { containerNumber } from './movement-data'

type Container = {
  equipmentId: string
  owner: string
  custodian: string
  transactionHash: string
  blockNumber: number
}

type ContainerIndex = {
  finalizedHeight: number
  containers: Container[]
}

export function Containers() {
  const [refresh, setRefresh] = useState(0)
  const [index, setIndex] = useState<ContainerIndex>()
  const [message, setMessage] = useState('Loading finalized registrations…')

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch('/api/containers', { signal: controller.signal })
        if (!response.ok) {
          const failure: { error?: string } = await response.json()
          throw new Error(failure.error ?? 'Registration index unavailable')
        }
        const next: ContainerIndex = await response.json()
        if (controller.signal.aborted) return
        setIndex(next)
        setMessage(`Indexed through finalized block ${next.finalizedHeight}`)
      } catch (error) {
        if (controller.signal.aborted) return
        setIndex(undefined)
        setMessage(error instanceof Error ? error.message : 'Registration index unavailable')
      }
    }

    void load()
    return () => controller.abort()
  }, [refresh])

  return (
    <section className="panel registrations">
      <div className="tools">
        <h2>Finalized registrations</h2>
        <button className="secondary" onClick={() => {
          setMessage('Loading finalized registrations…')
          setRefresh((current) => current + 1)
        }}>Refresh registrations</button>
      </div>
      <p role="status">{message}</p>
      {index && (index.containers.length === 0 ? <p>No finalized registrations yet.</p> : (
        <table>
          <thead><tr><th>Container</th><th>Owner</th><th>Custodian</th><th>Block</th><th>Transaction</th></tr></thead>
          <tbody>
            {index.containers.map((container) => (
              <tr key={container.equipmentId}>
                <td data-label="Container"><Link to={`/containers/${encodeURIComponent(container.equipmentId)}`}>
                  {containerNumber(container.equipmentId) ?? 'View equipment'} →</Link>
                  <Reference value={container.equipmentId}/></td>
                <td data-label="Owner"><Reference value={container.owner}/></td>
                <td data-label="Custodian"><Reference value={container.custodian}/></td>
                <td data-label="Block"><code>{container.blockNumber}</code></td>
                <td data-label="Transaction"><Reference value={container.transactionHash}/></td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  )
}

function Reference({ value }: { value: string }) {
  return <details>
    <summary><code>{value.slice(0, 6)}…{value.slice(-4)}</code></summary>
    <code>{value}</code>
  </details>
}
