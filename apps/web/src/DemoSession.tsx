import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ServiceStatus } from '../app/service-status'
import type { Access } from './movement-api'

const labels = {
  OPS: 'Operations', DISPATCH: 'Dispatcher', DEPOT: 'North Depot',
  TERMINAL: 'Rail Terminal', SUPERVISOR: 'Terminal supervisor',
}
type Role = keyof typeof labels
type Session = Access & { role: Role; serial: number }
const Context = createContext<{ session: Session | null; open: () => void } | null>(null)

export function useDemo() {
  const demo = useContext(Context)
  if (!demo) throw new Error('Missing demo provider')
  return demo
}

export function DemoSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<Role>('OPS')
  const [message, setMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const serial = useRef(0)
  function open() { dialog.current?.showModal() }
  function change(next: Session | null) {
    if (document.querySelector('[data-saving="true"]')) {
      window.alert('Wait for the save to finish before changing demo access.')
      return
    }
    if (session && document.querySelector('[data-dirty="true"]')
        && !window.confirm('Discard the unsaved form and change demo access?')) return
    serial.current++
    setSession(next)
    setMessage('')
    dialog.current?.close()
  }

  return <Context.Provider value={{ session, open }}>
    <header className="topbar"><div className="wrap">
      <h1><Link to="/containers"><svg viewBox="0 0 32 32" width="32" aria-hidden="true"><path fill="#f46b37" d="M16 1 30 8v16L16 31 2 24V8Z"/><path d="m3 8 13 7 13-7M16 15v15M9 12v15M23 12v15" fill="none" stroke="white" strokeWidth="2"/></svg>Container Tracking</Link></h1>
      <ServiceStatus/>
      <div className="access">
        <button className="secondary" onClick={open}>{session ? labels[session.role] + ' · Switch' : 'Demo access'}</button>
        {session && <button className="quiet" onClick={() => change(null)}>Sign out</button>}
      </div>
    </div></header>
    <dialog ref={dialog} aria-labelledby="access-title" onClose={event => event.currentTarget.querySelector('form')?.reset()}>
      <form onSubmit={event => {
        event.preventDefault()
        const field = event.currentTarget.elements.namedItem('token') as HTMLInputElement
        const token = field.value.trim()
        if (!token) return
        const id = serial.current + 1
        change({ role, token, serial: id, expire() {
          if (serial.current === id) {
            setSession(null)
            setMessage('Token rejected. Check your local demo credentials.')
          }
        } })
      }}>
        <h2 id="access-title">Demo access</h2>
        <p>Choose a workspace. Your local token determines which actions the server allows.</p>
        <label>Role<select value={role} onChange={event => setRole(event.target.value as Role)}>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Demo token<input name="token" type="password" required pattern="\S+" autoComplete="off" /></label>
        <p className="hint">Use DEMO_{role}_TOKEN from your local .env file. Access clears on reload.</p>
        <div className="actions"><button>Use role</button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
    {message && <p role="alert">{message}</p>}
    <main className="wrap">{children}</main>
  </Context.Provider>
}
