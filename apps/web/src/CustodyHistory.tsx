import { orderedCustodyHistory, type CustodyHistoryView } from './custody-history-data'

const eventLabels = {
  registration: 'Container registered',
  proposal: 'Handover proposed',
  acceptance: 'Handover accepted',
  'pickup-authorized': 'Pickup authorized',
  'pickup-revoked': 'Pickup authorization revoked',
  'hold-placed': 'Hold placed',
  'hold-cleared': 'Hold cleared',
  'ownership-transferred': 'Ownership transferred',
  retired: 'Container retired',
}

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
            <h3>{eventLabels[entry.type]}</h3>
            <p>Block <code>{entry.blockNumber}</code> · Log <code>{entry.logIndex}</code> · Transaction <code>{entry.transactionHash}</code></p>
          </li>
        ))}
      </ol>
    </section>
  )
}
