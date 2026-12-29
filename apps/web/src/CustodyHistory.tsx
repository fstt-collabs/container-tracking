import { orderedCustodyHistory, type CustodyHistoryView } from './custody-history-data'

import { custodyLabels as eventLabels, eventParties } from './journey'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { Pagination, usePages } from './Pagination'
import { HistoryValue } from './HistoryValue'

export type CustodyHistoryState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'failure'; message: string }
  | { status: 'ready'; container: CustodyHistoryView }

/** Displays a custody view model supplied by the detail route. */
export function CustodyHistory({ state }: { state: CustodyHistoryState }) {
  const results = usePages(state.status === 'ready' ? orderedCustodyHistory(state.container.history) : [],
    5, state.status === 'ready' ? state.container.equipmentId : '')
  if (state.status === 'loading') return <p role="status">Loading custody history…</p>
  if (state.status === 'not-found') return <p role="status">Container not found.</p>
  if (state.status === 'failure') return <p role="alert">Could not load custody history: {state.message}</p>

  const { container } = state
  return (
    <section className="custody" aria-labelledby="custody-heading">
      <h2 id="custody-heading"><ShieldCheck/>Finalized custody</h2>
      <p className="hint">Ordered by block and log. Facility reports do not transfer custody.</p>
      <dl>
        <dt>Owner</dt><dd><code>{container.owner}</code></dd>
        <dt>Current custodian</dt><dd><code>{container.custodian}</code></dd>
        {container.pendingRecipient && <><dt>Pending recipient</dt><dd><code>{container.pendingRecipient}</code></dd></>}
        {container.lifecycle?.pickupParty && <><dt>Pickup party</dt><dd><code>{container.lifecycle.pickupParty}</code></dd></>}
      </dl>
      <div {...results.anchor} className="custody-order">Oldest first <span>{results.controls.total} {results.controls.total === 1 ? 'event' : 'events'}</span></div>
      <ol aria-label="Ordered custody history" start={results.controls.from}>
        {results.items.map((entry) => (
          <li key={`${entry.transactionHash}-${entry.logIndex}`}>
            <details>
              <summary>
                <h3>{eventLabels[entry.type]}</h3>
                <span>Block <code>{entry.blockNumber}</code></span>
                <ChevronDown aria-hidden="true"/>
              </summary>
              <div className="receipt">
                {eventParties(entry).map(([label, address]) => <div key={label}>
                  <strong>{label}</strong><HistoryValue label={`${label.toLowerCase()} address`} value={address}/>
                </div>)}
                <p>Log index <code>{entry.logIndex}</code></p><strong>Transaction hash</strong>
                <HistoryValue label="transaction hash" value={entry.transactionHash}/>
              </div>
            </details>
          </li>
        ))}
      </ol>
      <Pagination label="Custody history" controls={results.controls}/>
    </section>
  )
}
