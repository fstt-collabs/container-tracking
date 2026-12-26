import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useDemo } from './DemoSession'
import { search } from './movement-api'

export function ContainerSearch() {
  const { session, open } = useDemo()
  const navigate = useNavigate()
  const [number, setNumber] = useState('')
  const [status, setStatus] = useState({ loading: false, error: '' })
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    setStatus({ loading: false, error: '' })
    return () => active.current?.abort()
  }, [session])

  return <section className="hero" aria-labelledby="search-heading">
    <div>
      <span className="eyebrow">Container registry</span>
      <h2 id="search-heading">Find a container</h2>
      <form className="search" onSubmit={async event => {
        event.preventDefault()
        if (!session) return open()
        active.current?.abort()
        const controller = new AbortController()
        active.current = controller
        setStatus({ loading: true, error: '' })
        try {
          const id = await search(session, number, controller.signal)
          if (!controller.signal.aborted) void navigate('/containers/' + id)
        } catch (error) {
          if (!controller.signal.aborted) setStatus({ loading: false, error: (error as Error).message })
        }
      }}>
        <input type="search" aria-label="Container number" value={number} required
          placeholder="Container number, e.g. MSCU1234567" onChange={event => {
            active.current?.abort()
            setNumber(event.target.value)
            setStatus({ loading: false, error: '' })
          }} />
        <button disabled={status.loading}>{status.loading ? 'Searching…' : 'Search'}</button>
      </form>
      {status.error ? <p role="alert">{status.error}</p> : <p className="hint">
        {session ? 'Use the number printed on the container.' : 'Use demo access to search by number, or open a registration below.'}
      </p>}
    </div>
    <svg className="freight" viewBox="0 0 340 174" aria-hidden="true">
      <path d="M15 126 225 77 329 110 114 167Z" fill="#0b2634" opacity=".5"/>
      <path d="M37 58 228 18 300 41 110 85Z" fill="#ffc08e"/>
      <path d="M110 85 300 41V117L110 161Z" fill="#ff8750"/>
      <path d="M37 58 110 85V161L37 133Z" fill="#cc542a"/>
      <g transform="translate(114 87) skewY(-13)">
        {Array.from({length: 18}, (_, i) => <path key={i} d={`M${i*10+4} 4v62`} stroke="#d95d31" strokeWidth="5"/>)}
        <path d="M0 0H182V70H0Z" stroke="#ffc493" strokeWidth="2" fill="none"/>
        <rect x="12" y="10" width="55" height="17" fill="#fff6e9"/>
        <text x="16" y="22" fill="#692e1b" fontSize="10" fontFamily="monospace">MSCU 123</text>
      </g>
      <g stroke="#782f23" strokeWidth="2" fill="none" transform="translate(42 65) skewY(20)">
        <path d="M0 0H63V65H0ZM31 0V65M0 40H63"/>
        <path d="M7 -2V67M24 -2V67M39 -2V67M56 -2V67" stroke="#ffe0bd"/>
      </g>
    </svg>
  </section>
}
