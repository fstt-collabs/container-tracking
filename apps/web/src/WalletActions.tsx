import { useEffect, useRef, useState } from 'react'
import { Plus, WalletCards } from 'lucide-react'
import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { latestPortMilestone, type CustodyHistoryView } from './custody-history-data'
import { actions, encodeNumber, portActions, send, waitForFinality, type Action, type Wallet } from './wallet'
import { EvidenceHash } from './EvidenceHash'
import { portState } from './port-state'
import { containerNumber } from './movement-data'

const portNext: Partial<Record<CustodyHistoryView['history'][number]['type'], Action[]>> = {
  'vessel-arrived': ['terminalReceipt'],
  'terminal-received': ['portStorage'],
  'port-storage': ['portStorage', 'inspectionPassed', 'inspectionFailed'],
  'port-inspection-failed': ['portStorage', 'inspectionPassed', 'inspectionFailed'],
  'port-inspection-passed': ['inspectionPassed', 'inspectionFailed', 'authorizePortExit'],
  'port-exit-authorized': ['portExit'],
  'port-exited': ['portDelivery'],
  'port-delivered': ['emptyReturn'],
  'port-cycle-closed': ['vesselArrival'],
}
const caseActions = new Set<Action>(['qualifyPortCase', 'upholdPortCase', 'dismissPortCase'])

export function WalletActions({ container, onFinalized }: { container?: CustodyHistoryView; onFinalized: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState<Action>(container ? 'proposeCustody' : 'register')
  const [pending, setPending] = useState(false)
  const [hash, setHash] = useState('')
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const lifecycle = container?.lifecycle
  if (lifecycle?.retired) return null
  const choices: Action[] = ['proposeCustody', 'authorizePickup', lifecycle?.held ? 'clearHold' : 'placeHold', 'transferOwnership', 'retire']
  if (lifecycle?.pickupParty) choices.push('revokePickup')
  if (container?.pendingRecipient && !lifecycle?.held) choices.splice(1, 0, 'acceptCustody')
  const port = container && latestPortMilestone(container.history)
  const cases = container && portState(container)
  if (!lifecycle?.held && !cases?.open.size) {
    if (port) choices.push(...(portNext[port.type] ?? []))
    else choices.push('vesselArrival')
  }
  if (port && port.type !== 'port-cycle-closed') choices.push('portIncident', 'portDispute')
  if (cases?.open.size) {
    if ([...cases.open.keys()].some(id => !cases.qualified.has(id))) choices.unshift('qualifyPortCase')
    if ([...cases.open.keys()].some(id => cases.qualified.has(id))) choices.unshift('upholdPortCase', 'dismissPortCase')
  }
  return <Dialog open={open} onOpenChange={value => {
    setOpen(value)
    if (value && !pending) { setHash(''); setError(''); setAction(container ? choices[0] : 'register') }
  }}>
    <DialogTrigger asChild><Button>{container ? <><WalletCards/>Wallet actions</> : <><Plus/>Register container</>}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader icon={WalletCards}><DialogTitle>{container ? 'Wallet actions' : 'Register container'}</DialogTitle>
        <DialogDescription>{container ? `Choose an action for ${containerNumber(container.equipmentId) ?? 'this container'}.` : 'Assign the initial owner and custodian. They can use different wallets.'}</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={async e => {
        e.preventDefault()
        if (pending || hash) return
        const form = new FormData(e.currentTarget)
        const controller = new AbortController()
        active.current = controller
        setPending(true)
        setError('')
        try {
          const id = container?.equipmentId ?? encodeNumber(String(form.get('number')))
          const wallet = (window as Window & { ethereum?: Wallet }).ethereum
          const evidence = portActions.has(action) ? String(form.get('evidence')).trim() : ''
          const tx = await send(wallet, id, action, form.getAll('address').map(v => String(v).trim()), controller.signal,
            evidence ? {
              evidence,
              ...(caseActions.has(action) && { caseId: String(form.get('caseId')).trim() }),
              ...(action === 'qualifyPortCase' && { severity: Number(form.get('severity')) }),
            } : undefined)
          setHash(tx)
          await waitForFinality(wallet!, id, tx, controller.signal)
          if (!controller.signal.aborted) {
            setOpen(false)
            onFinalized(id)
          }
        } catch (err) {
          setError((err as Error).message || 'Wallet request failed.')
        } finally { setPending(false) }
      }}>
        <fieldset disabled={pending || !!hash} className="grid gap-4">
          {container ? <label>Action<NativeSelect value={action} onChange={e => setAction(e.target.value as Action)}>
            {choices.map(key => <option key={key} value={key}>{actions[key][0]}</option>)}
          </NativeSelect></label> : <label>Container number<Input name="number" placeholder="MSCU1234567" required/></label>}
          {actions[action].slice(1).map(label => <label key={label}>{label}<Input name="address" required placeholder="0x…" pattern="0x[0-9a-fA-F]{40}"/></label>)}
          {caseActions.has(action) && <label>Case ID<Input name="caseId" inputMode="numeric" required pattern="[1-9][0-9]*"/></label>}
          {action === 'qualifyPortCase' && <label>Severity (1–3)<Input name="severity" type="number" min={1} max={3} required/></label>}
          {portActions.has(action) && <EvidenceHash key={action}/>}
          {action === 'retire' && <p className="text-destructive">Retirement is permanent and prevents new handovers and trips.</p>}
        </fieldset>
        <p className="form-note"><WalletCards size={17}/>Sign with the authorized wallet. Portline checks the network before submitting.</p>
        {hash && <code className="break-all text-xs">{hash}</code>}
        {error && <p role="alert">{error}</p>}
        <Button variant={action === 'retire' ? 'destructive' : 'default'} disabled={pending || !!hash}>
          {pending ? (hash ? 'Waiting for finality…' : 'Check your wallet…') : actions[action][0]}
        </Button>
      </form>
    </DialogContent>
  </Dialog>
}
