import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { Building2, ChevronDown, LayoutDashboard, Container as ContainerIcon, LogOut, Search, UserRound, Users } from 'lucide-react'
import { ServiceStatus } from '../app/service-status'
import type { Access } from './movement-api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'
import { QuickSearch } from './ContainerSearch'
import { Kbd } from './components/ui/kbd'
import { OrganizationLogin, OrganizationMembers, organizationRequest, type Account, type Organization } from './OrganizationAccess'

const labels = {
  OPS: 'Operations', DISPATCH: 'Dispatcher', DEPOT: 'North Depot',
  TERMINAL: 'Rail Terminal', SUPERVISOR: 'Terminal supervisor', SEAPORT: 'Sea Terminal',
}
type Role = keyof typeof labels
export type Session = Access & { role?: Role; account?: Account; serial: number }
const Context = createContext<{ session: Session | null; org: Organization | null; signingIn: boolean; open: () => void } | null>(null)

export function useDemo() {
  const demo = useContext(Context)
  if (!demo) throw new Error('Missing demo provider')
  return demo
}

export function DemoSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<Role>('OPS')
  const [message, setMessage] = useState('')
  const [modal, setModal] = useState<'role' | 'search' | 'members' | null>(null)
  // Keep navigation waiting until the dialog has released its focus trap.
  const [roleDialogActive, setRoleDialogActive] = useState(false)
  const [org, setOrg] = useState<Organization | null>(null)
  const serial = useRef(0)
  useEffect(() => {
    let active = true
    organizationRequest<Organization>('').then(data => {
      if (active && typeof data?.id === 'string' && typeof data.name === 'string') setOrg(data)
    }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey ||
        document.querySelector('[role=dialog],dialog[open]') ||
        (e.target instanceof Element && e.target.matches('input,textarea,select,[contenteditable]'))) return
      e.preventDefault()
      setModal('search')
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  function change(next: Session | null) {
    if (document.querySelector('[data-saving=true]')) return window.alert('Wait for the save to finish before changing access.')
    if (document.querySelector('[data-dirty=true]') && !window.confirm('Discard unsaved changes?')) return
    if (session?.account) void organizationRequest('/logout', session.token, {}).catch(() => {})
    serial.current++
    setSession(next)
    setMessage('')
    setModal(null)
  }
  function credential(token: string, identity: Pick<Session, 'role' | 'account'>) {
    const id = serial.current + 1
    change({ ...identity, token, organization: !!identity.account, serial: id, expire() {
      if (serial.current === id) {
        serial.current++
        setSession(null)
        setMessage(identity.account ? 'Session ended. Sign in again.' : 'Token rejected. Check your local demo credentials.')
      }
    } })
  }
  return <Context.Provider value={{ session, org, signingIn: modal === 'role' || roleDialogActive, open: () => setModal('role') }}>
    <header className="topbar"><div className="wrap flex items-center gap-4">
      <Link to={org ? '/dashboard' : '/'} className="brand" aria-label="Portline home">
        <svg viewBox="0 0 36 36" aria-hidden="true" width="35" fill="currentColor">
          <path d="m18 1 15 8.5L18 18 3 9.5Z"/><path d="m3 12 14 8v15L3 27Z" fill="#1847cb"/>
          <path d="m33 12-14 8v15l5-3v-5l9-5Z"/><path d="m27 27.7 6-3.5V27l-6 3.5Z"/>
        </svg>Portline
      </Link>
      <nav aria-label="Main" className="flex items-center gap-1">
        <NavLink to="/dashboard"><LayoutDashboard size={17}/>Dashboard</NavLink>
        <NavLink to="/containers"><ContainerIcon size={17}/>Containers</NavLink>
      </nav>
      <Button variant="outline" className="quick-search ml-auto" aria-label="Find a container" onClick={() => setModal('search')}>
        <Search/><span>Search containers…</span><Kbd>/</Kbd>
      </Button>
      <Button variant="ghost" className="account" onClick={() => setModal('role')}>
        <span><UserRound/></span><div className="identity">{org && <small aria-hidden="true">{org.name}</small>}
          {session?.account?.username ?? (session?.role ? labels[session.role] + ' · Switch' : org ? 'Sign in' : 'Demo access')}</div><ChevronDown/>
      </Button>
    </div></header>
    {modal === 'search' && <QuickSearch close={() => setModal(null)}/>}
    {modal === 'members' && session?.account?.role === 'admin' &&
      <OrganizationMembers token={session.token} close={() => setModal(null)}/>}
    <Dialog open={modal === 'role'} onOpenChange={open => !open && setModal(null)}>
      <DialogContent onOpenAutoFocus={() => setRoleDialogActive(true)} onCloseAutoFocus={() => setRoleDialogActive(false)}>
        <DialogHeader icon={org ? Building2 : UserRound}><DialogTitle>{org?.name ?? 'Demo access'}</DialogTitle>
          <DialogDescription>{session?.account ? `Signed in as ${session.account.username}` : org ? 'Sign in with your employee account.' :
            'Choose a workspace. Your token determines which actions the server allows.'}</DialogDescription></DialogHeader>
        {org ? session?.account ? <div className="grid gap-3">
          <dl className="account-info"><dt>Role</dt><dd>{({admin:'Administrator',dispatch:'Dispatcher',reporter:'Facility reporter',reviewer:'Reviewer',adjudicator:'Port adjudicator'})[session.account.role]}</dd>
            {session.account.facilityId && <><dt>Facility</dt><dd>{session.account.facilityId}</dd></>}</dl>
          {session.account.role === 'admin' && <Button onClick={() => setModal('members')}><Users/>Manage employees</Button>}
          <Button variant="outline" onClick={() => change(null)}><LogOut/>Sign out</Button>
        </div> : <OrganizationLogin onLogin={(account, token) => credential(token, { account })}/> :
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault()
          const token = String(new FormData(event.currentTarget).get('token')).trim()
          credential(token, { role })
        }}>
          <label>Role<NativeSelect value={role} onChange={event => setRole(event.target.value as Role)}>
            {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </NativeSelect></label>
          <label>Demo token<Input name="token" type="password" required pattern="\S+" autoComplete="off"/></label>
          <p className="hint">Use DEMO_{role}_TOKEN from the local .env file. Access clears on reload.</p>
          <div className="flex justify-end gap-2">
            {session && <Button variant="ghost" type="button" onClick={() => change(null)}><LogOut/>Sign out</Button>}
            <Button>Use role</Button>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
    <main className="wrap">{message && <p role="alert">{message}</p>}{children}</main>
    <footer className="wrap"><ServiceStatus/><Link to="/?example=1">View sample journey</Link></footer>
  </Context.Provider>
}
