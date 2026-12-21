import { useEffect, useState } from 'react'
import { Link } from 'react-router'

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
    <section>
      <h2>Finalized registrations</h2>
      <button onClick={() => {
        setMessage('Loading finalized registrations…')
        setRefresh((current) => current + 1)
      }}>Refresh registrations</button>
      <p role="status">{message}</p>
      {index && (index.containers.length === 0 ? <p>No finalized registrations yet.</p> : (
        <table>
          <thead>
            <tr><th>Equipment ID</th><th>Owner</th><th>Custodian</th><th>Block</th><th>Transaction</th></tr>
          </thead>
          <tbody>
            {index.containers.map((container) => (
              <tr key={container.equipmentId}>
                <td><Link to={`/containers/${encodeURIComponent(container.equipmentId)}`}><code>{container.equipmentId}</code></Link></td>
                <td><code>{container.owner}</code></td>
                <td><code>{container.custodian}</code></td>
                <td>{container.blockNumber}</td>
                <td><code>{container.transactionHash}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  )
}
