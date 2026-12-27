import { useEffect, useRef, useState } from 'react'
import { Plus, WalletCards } from 'lucide-react'
import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import type { CustodyHistoryView } from './custody-history-data'
import { actions, encodeNumber, send, waitForFinality, type Action, type Wallet } from './wallet'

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
  return <Dialog open={open} onOpenChange={value => {
    setOpen(value)
    if (value && !pending) { setHash(''); setError(''); setAction(container ? 'proposeCustody' : 'register') }
  }}>
    <DialogTrigger asChild><Button>{container ? <><WalletCards/>Wallet actions</> : <><Plus/>Register container</>}</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>{container ? 'Wallet actions' : 'Register container'}</DialogTitle>
        <DialogDescription>Review and sign in your browser wallet on Anvil (31337). The registry checks your authority.</DialogDescription></DialogHeader>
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
          const tx = await send(wallet, id, action, form.getAll('address').map(v => String(v).trim()), controller.signal)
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
          {action === 'retire' && <p className="text-destructive">Retirement is permanent and prevents new handovers and trips.</p>}
        </fieldset>
        {hash && <code className="break-all text-xs">{hash}</code>}
        {error && <p role="alert">{error}</p>}
        <Button variant={action === 'retire' ? 'destructive' : 'default'} disabled={pending || !!hash}>
          {pending ? (hash ? 'Waiting for finality…' : 'Check your wallet…') : actions[action][0]}
        </Button>
      </form>
    </DialogContent>
  </Dialog>
}
