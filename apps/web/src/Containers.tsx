import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { containerNumber } from './movement-data'
import { ContainerSearch } from './ContainerSearch'
import { WalletActions } from './WalletActions'
import { Button } from './components/ui/button'
import { Card } from './components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table'
import { Badge } from './components/ui/badge'
import { Skeleton } from './components/ui/skeleton'
import { Freight } from './Freight'

type Registration = {
  equipmentId: string; owner: string; custodian: string; transactionHash: string; blockNumber: number
  lifecycle: { held: boolean; retired: boolean }
}
export function Containers() {
  const [refresh, setRefresh] = useState(0)
  const [index, setIndex] = useState<{ finalizedHeight: number; containers: Registration[] }>()
  const [message, setMessage] = useState('')
  const navigate = useNavigate()
  useEffect(() => {
    const controller = new AbortController()
    setIndex(undefined)
    setMessage('')
    async function load() {
      try {
        const response = await fetch('/api/containers', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const next = await response.json()
        if (!Array.isArray(next.containers)) throw new Error()
        if (!controller.signal.aborted) setIndex(next)
      } catch {
        if (!controller.signal.aborted) setMessage('Registry unavailable. Check the local services and registry address.')
      }
    }
    void load()
    return () => controller.abort()
  }, [refresh])
  return <>
    <div className="page-heading">
      <Freight/><div className="grow"><h1>Containers</h1><p className="hint">Finalized registrations</p></div>
      <WalletActions onFinalized={id => void navigate('/containers/' + id)}/>
    </div>
    <Card className="registry">
      <div className="tools"><ContainerSearch/>
        <Button variant="outline" onClick={() => setRefresh(n => n + 1)}><RefreshCw/>Refresh registrations</Button>
      </div>
      {!index && !message && <Skeleton className="h-32"/>}
      {message && <p role="status">{message}</p>}
      {index && <><p className="hint">{index.containers.length} containers · Finalized through block #{index.finalizedHeight}</p>
        {!!index.containers.length && <Table>
          <TableHeader><TableRow>{['Container', 'Status', 'Owner', 'Custodian', 'Block', 'Transaction'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{index.containers.map(c => <TableRow key={c.equipmentId}>
            <TableCell><Link className="font-semibold text-primary" to={`/containers/${c.equipmentId}`}>
              {containerNumber(c.equipmentId) ?? 'View equipment'} →</Link><Reference value={c.equipmentId}/></TableCell>
            <TableCell><Badge variant="secondary">{c.lifecycle?.retired ? 'Retired' : c.lifecycle?.held ? 'On hold' : 'Active'}</Badge></TableCell>
            <TableCell><Reference value={c.owner}/></TableCell><TableCell><Reference value={c.custodian}/></TableCell>
            <TableCell>#{c.blockNumber}</TableCell><TableCell><Reference value={c.transactionHash}/></TableCell>
          </TableRow>)}</TableBody>
        </Table>}</>}
      {!index?.containers.length && <Button asChild variant="outline" className="self-start"><Link to="/?example=1">Explore sample journey <ArrowRight/></Link></Button>}
    </Card>
  </>
}

function Reference({ value }: { value: string }) {
  return <details className="max-w-44 text-xs text-muted-foreground whitespace-normal">
    <summary><code>{value.slice(0, 6)}…{value.slice(-4)}</code></summary>
    <code>{value}</code>
  </details>
}
