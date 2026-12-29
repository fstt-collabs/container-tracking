import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowRight, Container, RefreshCw } from 'lucide-react'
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
      <Freight/><div className="grow"><h1>Containers</h1><Link className="text-sm text-primary" to="/dashboard">Operations dashboard →</Link></div>
      <WalletActions onFinalized={id => void navigate('/containers/' + id)}/>
    </div>
    <Card className="registry">
      <div className="tools"><ContainerSearch/>
        <Button variant="outline" aria-label="Refresh registrations" onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw className={!index && !message ? 'motion-safe:animate-spin' : ''}/><span>Refresh registrations</span>
        </Button>
      </div>
      {!index && !message && <Skeleton className="h-32"/>}
      {message && <p role="status">{message}</p>}
      {index && <><p className="hint">{index.containers.length} {index.containers.length === 1 ? 'container' : 'containers'} · Finalized through block #{index.finalizedHeight}</p>
        {!!index.containers.length && <Table>
          <TableHeader><TableRow>{['Container', 'Status', 'Owner', 'Custodian', 'Block', 'Transaction'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{index.containers.map(c => <TableRow key={c.equipmentId}>
            <TableCell><Link className="font-semibold text-primary hover:underline" to={`/containers/${c.equipmentId}`}>
              {containerNumber(c.equipmentId) ?? 'View equipment'} →</Link><Reference value={c.equipmentId}/></TableCell>
            <TableCell><Badge variant="secondary" className={c.lifecycle?.retired ? '' : c.lifecycle?.held
              ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}>
              {c.lifecycle?.retired ? 'Retired' : c.lifecycle?.held ? 'On hold' : 'Active'}</Badge></TableCell>
            <TableCell data-label="Owner"><Reference value={c.owner}/></TableCell>
            <TableCell data-label="Custodian"><Reference value={c.custodian}/></TableCell>
            <TableCell data-label="Block">#{c.blockNumber}</TableCell>
            <TableCell data-label="Transaction"><Reference value={c.transactionHash}/></TableCell>
          </TableRow>)}</TableBody>
        </Table>}</>}
      {index?.containers.length === 0 && <div className="grid justify-items-center gap-2 py-6 text-center">
        <Container className="size-9 text-primary" strokeWidth={1.5}/>
        <h2>No containers registered yet</h2>
        <p className="hint">Register your first container using the registrar’s wallet.</p>
      </div>}
      {(message || index?.containers.length === 0) && <Button asChild variant="outline" className="self-center"><Link to="/?example=1">Explore sample journey <ArrowRight/></Link></Button>}
    </Card>
  </>
}

function Reference({ value }: { value: string }) {
  return <details className="max-w-44 text-xs text-muted-foreground whitespace-normal">
    <summary><code>{value.slice(0, 6)}…{value.slice(-4)}</code></summary>
    <code>{value}</code>
  </details>
}
