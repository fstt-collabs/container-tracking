import { orderedCustodyHistory, type CustodyHistoryView } from './custody-history-data'

export type CustodyHistoryState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'failure'; message: string }
  | { status: 'ready'; container: CustodyHistoryView }

/** Displays a custody view model supplied by the detail route. */
export function CustodyHistory({ state }: { state: CustodyHistoryState }) {
  if (state.status === 'loading') return <p role="status">Loading custody history…</p>
  if (state.status === 'not-found') return <p role="status">Container not found.</p>
  if (state.status === 'failure') return <p role="alert">Could not load custody history: {state.message}</p>

  const { container } = state
  const history = orderedCustodyHistory(container.history)
  return (
    <section aria-labelledby="custody-heading">
      <h2 id="custody-heading">Finalized custody</h2>
      <p className="hint">Ordered by block and log. Facility reports do not transfer custody.</p>
      <dl>
        <dt>Owner</dt><dd><code>{container.owner}</code></dd>
        <dt>Current custodian</dt><dd><code>{container.custodian}</code></dd>
        {container.pendingRecipient && <><dt>Pending recipient</dt><dd><code>{container.pendingRecipient}</code></dd></>}
      </dl>
      <ol aria-label="Ordered custody history">
        {history.map((entry) => (
          <li key={`${entry.transactionHash}-${entry.logIndex}`}>
            <h3>{entry.type === 'proposal' ? 'Handover proposed' : entry.type === 'acceptance' ? 'Handover accepted' : 'Container registered'}</h3>
            <p>Block <code>{entry.blockNumber}</code> · Log <code>{entry.logIndex}</code> · Transaction <code>{entry.transactionHash}</code></p>
          </li>
        ))}
      </ol>
    </section>
  )
}
