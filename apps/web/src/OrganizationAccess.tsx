import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound, Users } from 'lucide-react'
import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import type { Facility } from './movement-data'

export type Organization = { id: string; name: string; authorityWallet?: string }
export type Account = {
  username: string; role: 'admin' | 'dispatch' | 'reporter' | 'reviewer' | 'adjudicator'; facilityId: string; active: boolean
}

export async function organizationRequest<T>(path: string, token?: string, body?: object): Promise<T> {
  const response = await fetch('/api/organization' + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.message ?? 'Organization service unavailable.')
  return data
}

export function OrganizationLogin({ onLogin }: { onLogin: (account: Account, token: string) => void }) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      const { account, token } = await organizationRequest<{ account: Account; token: string }>('/login', undefined, {
        username: fields.get('username'), password: fields.get('password'),
      })
      onLogin(account, token)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const [visible, setVisible] = useState(false)
  return <form className="grid gap-4" onSubmit={login}>
    <label>Username<span className="field-icon"><UserRound/><Input name="username" required autoComplete="username" autoCapitalize="none" placeholder="Employee username"/></span></label>
    <div className="grid gap-1.5"><label htmlFor="account-password">Password</label>
      <div className="field-icon"><LockKeyhole/><Input id="account-password" name="password" required type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password"/>
        <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(v => !v)}>{visible ? <EyeOff/> : <Eye/>}</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <Button disabled={saving}>{saving ? 'Signing in…' : 'Sign in'}<ArrowRight/></Button>
    <p className="hint text-center">Reloading this tab ends your session.</p>
  </form>
}

function Roles({ value, onChange }: { value: Account['role']; onChange: (value: Account['role']) => void }) {
  return <NativeSelect value={value} onChange={e => onChange(e.target.value as Account['role'])}>
    <option value="reviewer">Reviewer</option><option value="dispatch">Dispatcher</option><option value="reporter">Facility reporter</option>
    <option value="adjudicator">Port adjudicator</option>
  </NativeSelect>
}

export function OrganizationMembers({ token, close }: { token: string; close: () => void }) {
  const [data, setData] = useState<{ members: Account[]; facilities: Facility[] }>()
  const [selected, setSelected] = useState<Account>()
  const [role, setRole] = useState<Account['role']>('reviewer')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  function load() {
    return organizationRequest<NonNullable<typeof data>>('/members', token)
  }
  useEffect(() => {
    let active = true
    load().then(result => { if (active) setData(result) }).catch(cause => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [token])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setError('')
    setMessage('')
    setPassword('')
    setPending(true)
    const assignment = { role, facilityId: role === 'reporter' ? fields.get('facility') : '', active: !selected || fields.has('active') }
    try {
      if (selected) {
        await organizationRequest('/members/' + encodeURIComponent(selected.username), token, assignment)
        setMessage('Employee access updated.')
      } else {
        const invited = await organizationRequest<{ password: string }>('/members', token, { ...assignment, username: fields.get('username') })
        setPassword(invited.password)
        setMessage('Employee added. Share the generated password privately; it is displayed only here.')
      }
      setSelected(undefined)
      setRole('reviewer')
      setData(await load())
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setPending(false)
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !pending) close() }}>
    <DialogContent className="members">
      <DialogHeader icon={Users}><DialogTitle>Manage employees</DialogTitle>
        <DialogDescription>Invite a colleague or edit their access to this organization.</DialogDescription></DialogHeader>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {password && <Input readOnly value={password} aria-label="Generated password" onFocus={event => event.currentTarget.select()}/>}
      {!data && !error && <p role="status">Loading employees…</p>}
      {data && <div className="member-layout">
        <div className="member-list">
          {[undefined, ...data.members.filter(m => m.role !== 'admin')].map(account =>
            <button key={account?.username ?? ''} type="button" disabled={pending}
              aria-pressed={account?.username === selected?.username} onClick={() => {
                if (account?.username === selected?.username) return
                setSelected(account)
                setRole(account?.role ?? 'reviewer')
                setPassword('')
                setMessage('')
                setError('')
              }}>
              <strong>{account?.username ?? '+ Invite employee'}</strong>
              {account && <span>{account.role}{account.active ? '' : ' · Inactive'}</span>}
            </button>)}
        </div>
        <form className="grid content-start gap-4" key={selected?.username ?? `invite:${data.members.length}`} onSubmit={save}>
          {selected && <h3>{selected.username}</h3>}
          {!selected && <label>New username<Input name="username" required pattern="[a-z0-9][a-z0-9._\-]{0,62}"/></label>}
          <label>Role<Roles value={role} onChange={setRole}/></label>
          {role === 'reporter' && <label>Facility<NativeSelect name="facility" required defaultValue={selected?.facilityId || ''}>
            <option value="">Choose a facility</option>
            {data.facilities.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
          </NativeSelect></label>}
          {selected && <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={selected.active}/>Active account</label>}
          <Button disabled={pending}>{selected ? 'Save access' : 'Generate employee password'}</Button>
        </form>
      </div>}
    </DialogContent>
  </Dialog>
}
