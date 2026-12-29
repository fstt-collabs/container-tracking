import { useState } from 'react'
import { Coins } from 'lucide-react'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './components/ui/dialog'
import { checkChain, type Wallet } from './wallet'

const to = import.meta.env.VITE_LOGISTICS_CREDITS
const unit = 10n ** 18n
const word = (value: string) => value.replace(/^0x/, '').padStart(64, '0')
const rights = ['None', 'Tracking access', 'Logistics authorization']

export function Credits({ id }: { id: string }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [recipient, setRecipient] = useState('')
  const [hash, setHash] = useState('')
  if (!/^0x[\da-f]{40}$/i.test(to)) return null

  async function request(action: 'read' | 'reward' | 'tracking' | 'authorization') {
    setBusy(true)
    setError('')
    setStatus('')
    setHash('')
    try {
      const wallet = (window as Window & { ethereum?: Wallet }).ethereum
      if (!wallet) throw new Error('Connect a browser wallet.')
      const accounts = await wallet.request({ method: 'eth_requestAccounts' })
      if (!Array.isArray(accounts) || !/^0x[\da-f]{40}$/i.test(accounts[0])) throw new Error('Select an account.')
      const from = accounts[0]
      await checkChain(wallet)
      async function read(data: string) {
        const result = await wallet!.request({ method: 'eth_call', params: [{ to, data }, 'latest'] })
        if (typeof result !== 'string' || !/^0x[\da-f]{64}$/i.test(result)) throw new Error('Check the credits contract address.')
        return BigInt(result)
      }
      // ERC-20 balanceOf(address), LogisticsCredits.entitlements(address,bytes32)
      const balance = () => read('0x70a08231' + word(from))
      const right = () => read('0xa26ae5ff' + word(from) + word(id))
      await balance()
      if (action !== 'read') {
        if (action === 'reward' && !/^0x[\da-f]{40}$/i.test(recipient)) throw new Error('Enter the contributor’s wallet.')
        // reward(address,uint256,bytes32) or redeem(uint8,bytes32)
        const data = (action === 'reward' ? '0x7dad66f7' + word(recipient) + word(unit.toString(16))
          : '0x8fad7e7b' + word(action === 'tracking' ? '1' : '2')) + word(id)
        await checkChain(wallet)
        const tx = await wallet.request({ method: 'eth_sendTransaction', params: [{ from, to, data, value: '0x0' }] })
        if (typeof tx !== 'string' || !/^0x[\da-f]{64}$/i.test(tx)) throw new Error('Check the transaction in your wallet.')
        setHash(tx)
        for (let i = 0; ; i++) {
          const receipt = await wallet.request({ method: 'eth_getTransactionReceipt', params: [tx] }) as {status: string} | null
          if (receipt && Number(receipt.status) === 1) break
          if (receipt) throw new Error('Reverted. Check issuer rights, balance and previous claims.')
          if (i >= 30) throw new Error('Still pending. Check the transaction before retrying.')
          await new Promise(resolve => setTimeout(resolve, 1500))
        }
      }
      await checkChain(wallet)
      const amount = await balance()
      const fraction = (amount % unit).toString().padStart(18, '0').replace(/0+$/, '')
      setStatus(`${action === 'read' ? 'Latest' : 'Mined'} · ${from.slice(0, 8)}…${from.slice(-4)} · ${amount / unit}${fraction ? '.' + fraction : ''} PLCR · ${rights[Number(await right())]}`)
    } catch (err) { setError((err as Error).message || 'Wallet request failed.') }
    finally { setBusy(false) }
  }
  return <Dialog onOpenChange={open => { if (open && !busy) { setStatus(''); setError(''); setHash('') } }}>
    <DialogTrigger asChild><Button variant="outline"><Coins/>Credits</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader icon={Coins}><DialogTitle>Logistics credits</DialogTitle>
        <DialogDescription>Manage PLCR for this container using your connected wallet.</DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="grid gap-3">
        <Button variant="outline" onClick={() => request('read')}>Check balance and right</Button>
        <p className="hint border-t pt-4">Each issuer can reward one contribution per container.</p>
        <label>Contributor wallet<Input value={recipient} onChange={e => setRecipient(e.target.value.trim())} placeholder="0x…"/></label>
        <Button onClick={() => request('reward')}>Reward 1 PLCR</Button>
        <p className="hint border-t pt-4">Redeem 1 PLCR once per right. Employee access stays unchanged.</p>
        <Button variant="outline" onClick={() => request('tracking')}>Redeem for tracking</Button>
        <Button variant="outline" onClick={() => request('authorization')}>Redeem for authorization</Button>
      </fieldset>
      {busy && <p>Waiting for the wallet or receipt…</p>}
      {hash && <code className="break-all text-xs">{hash}</code>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </DialogContent>
  </Dialog>
}
