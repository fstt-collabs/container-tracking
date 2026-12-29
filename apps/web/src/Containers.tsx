import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowRight, ArrowUpDown, Check, Container, Copy, FileText, RefreshCw, ShieldCheck } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { containerNumber } from './movement-data'
import { ContainerSearch } from './ContainerSearch'
import { Pagination, usePages } from './Pagination'
import { WalletActions } from './WalletActions'
import { Button } from './components/ui/button'
import { Card } from './components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table'
import { Badge } from './components/ui/badge'
import { Skeleton } from './components/ui/skeleton'

type Registration = {
  equipmentId: string; owner: string; custodian: string; transactionHash: string; blockNumber: number
  lifecycle: { held: boolean; retired: boolean }
}
export function Containers() {
  const [filter, setFilter] = useState('All')
  const [newest, setNewest] = useState(false)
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
  const rows = index?.containers ?? []
  const visible = rows.filter(c => filter === 'All' || status(c) === filter)
    .sort((a,b) => newest ? b.blockNumber - a.blockNumber : a.blockNumber - b.blockNumber)
  const results = usePages(visible, 10, `${filter}:${newest}`)
  return <>
    <div className="dashboard-heading registry-heading">
      <div><h1>Containers</h1><p className="subhead">Track ownership and custody across the shared registry.</p></div>
      <WalletActions onFinalized={id => void navigate('/containers/' + id)}/>
    </div>
    <Card className="registry">
      <div {...results.anchor} className="tools">
        <div className="registry-filters" role="group" aria-label="Registration status">
          {['All','Active','On hold','Retired'].map(label => <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>
            {label}<span>{label === 'All' ? rows.length : rows.filter(c => status(c) === label).length}</span>
          </button>)}
        </div>
        <ContainerSearch/>
        <Button variant="outline" aria-label="Refresh registrations" onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw className={!index && !message ? 'motion-safe:animate-spin' : ''}/>
        </Button>
      </div>
      {!index && !message && <Skeleton className="h-32"/>}
      {message && <p role="status">{message}</p>}
      {index && <>
        {!!visible.length && <Table>
          <TableHeader><TableRow>{['Container', 'Registration', 'Owner', 'Custodian'].map(h => <TableHead key={h}>{h}</TableHead>)}
            <TableHead aria-sort={newest ? 'descending' : 'ascending'}><button className="flex items-center gap-2" onClick={() => setNewest(!newest)}>Block <ArrowUpDown size={14}/></button></TableHead>
            <TableHead>Record</TableHead></TableRow></TableHeader>
          <TableBody>{results.items.map(c => <TableRow key={c.equipmentId}>
            <TableCell><Link className="equipment-link" to={`/containers/${c.equipmentId}`}>
              <Container/>{containerNumber(c.equipmentId) ?? 'View equipment'} →</Link></TableCell>
            <TableCell><Badge variant="secondary" className="registration" data-state={status(c)}><i aria-hidden="true"/><span>{status(c)}</span></Badge></TableCell>
            <TableCell data-label="Owner"><Address value={c.owner}/></TableCell>
            <TableCell data-label="Custodian"><Address value={c.custodian}/></TableCell>
            <TableCell data-label="Registration block"><span className="block-number">#{c.blockNumber}</span></TableCell>
            <TableCell data-label="Record"><RecordDialog entry={c}/></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
        {!!rows.length && !visible.length && <div className="empty-filter"><Container/><h2>No matches for “{filter}”</h2>
          <Button variant="outline" onClick={() => setFilter('All')}>Show all containers</Button></div>}
        <div className="registry-meta">{results.controls.pages > 1 ? <Pagination label="Registry" controls={results.controls}/> :
          <span>{visible.length} of {rows.length} containers</span>}
          <span><ShieldCheck size={15}/>Finalized through block #{index.finalizedHeight}</span></div></>}
      {index?.containers.length === 0 && <div className="grid justify-items-center gap-2 py-6 text-center">
        <Container className="size-9 text-primary" strokeWidth={1.5}/>
        <h2>No containers registered yet</h2>
        <p className="hint">Register your first container using the registrar’s wallet.</p>
      </div>}
      {(message || index?.containers.length === 0) && <Button asChild variant="outline" className="self-center"><Link to="/?example=1">Explore sample journey <ArrowRight/></Link></Button>}
    </Card>
  </>
}

function status(c: Registration) {
  return c.lifecycle?.retired ? 'Retired' : c.lifecycle?.held ? 'On hold' : 'Active'
}

function Address({ value }: { value: string }) {
  return <span className="wallet-id" title={value}>
    <i aria-hidden="true" style={{background: `linear-gradient(135deg, #${value.slice(2,8)}, #${value.slice(-6)})`}}/>
    <code>{value.slice(0, 6)}…{value.slice(-4)}</code>
  </span>
}

function RecordDialog({ entry }: { entry: Registration }) {
  const [copied, setCopied] = useState('')
  const [error, setError] = useState(false)
  const number = containerNumber(entry.equipmentId) ?? 'Container'
  return <Dialog onOpenChange={() => { setCopied(''); setError(false) }}>
    <DialogTrigger asChild><Button size="sm" variant="outline" aria-label={`View record for ${number}`}><FileText/>View</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader icon={FileText}><DialogTitle>{number}</DialogTitle>
        <DialogDescription>Registered in block #{entry.blockNumber} · {status(entry)}</DialogDescription></DialogHeader>
      <dl className="record-fields">
        {Object.entries({'Equipment ID':entry.equipmentId, Owner:entry.owner, Custodian:entry.custodian, 'Registration transaction':entry.transactionHash}).map(([label,value]) =>
          <div key={label}><dt>{label}</dt><dd><code>{value}</code>
            <Button size="icon-sm" variant="ghost" aria-label={`Copy ${label}`} onClick={async () => {
              try { await navigator.clipboard.writeText(value); setCopied(label); setError(false) }
              catch { setCopied(''); setError(true) }
            }}>{copied === label ? <Check/> : <Copy/>}</Button></dd></div>)}
      </dl>
      {error && <p role="alert">Select the value to copy it manually.</p>}
      <Button asChild><Link to={`/containers/${entry.equipmentId}`}>Open container history <ArrowRight/></Link></Button>
    </DialogContent>
  </Dialog>
}
