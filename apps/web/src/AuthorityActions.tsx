import { useEffect, useRef, useState } from 'react'
import type { CustodyHistoryView } from './custody-history-data'
import { NativeSelect } from './components/ui/native-select'
import { EvidenceHash } from './EvidenceHash'
import { loadCustodyHistory } from './load-custody-history'
import { pilotRequest, PilotError, type Access } from './movement-api'
import { record } from './movement-data'
import { portState } from './port-state'
import { EntryForm, SaveForm } from './SaveForm'
import { actions } from './wallet'

type AuthorityAction = 'qualifyPortCase' | 'upholdPortCase' | 'dismissPortCase' | 'inspectionPassed'

export function AuthorityActions({ container, access, wallet, refresh }: {
  container: CustodyHistoryView; access: Access; wallet: string; refresh: () => void
}) {
  const { open, qualified, stage } = portState(container)
  const pendingCases = [...open.keys()].filter(id => !qualified.has(id))
  const assessedCases = [...open.keys()].filter(id => qualified.has(id))
  const choices: AuthorityAction[] = []
  if (pendingCases.length) choices.push('qualifyPortCase')
  if (assessedCases.length) choices.push('upholdPortCase', 'dismissPortCase')
  if (!open.size && !container.lifecycle?.held && stage?.type === 'port-inspection-failed') choices.push('inspectionPassed')
  const [selected, setSelected] = useState<AuthorityAction>()
  const [status, setStatus] = useState('')
  const [finalized, setFinalized] = useState(false)
  useEffect(() => {
    if (finalized) refresh()
  }, [finalized, refresh])
  const retry = useRef<{ fields: string; requestId: string }>(null)
  const action = selected && choices.includes(selected) ? selected : choices[0]
  const caseIDs = action === 'qualifyPortCase' ? pendingCases : assessedCases
  if (!action) return <p className="hint">No port authority action is pending for this container.</p>

  return <EntryForm label="Port authority actions">
    <SaveForm title="port authority action" reload={refresh} onSaved={() => setFinalized(true)} submit={async (form, signal) => {
      const input = {
        action, caseId: String(form.get('caseId') ?? ''), evidence: String(form.get('evidence') ?? '').trim(),
        severity: Number(form.get('severity') ?? 0),
      }
      const fields = JSON.stringify(input)
      if (retry.current?.fields !== fields) retry.current = { fields, requestId: crypto.randomUUID() }
      setStatus('Submitting through the organization wallet…')
      try {
        const result = await pilotRequest(access, `/containers/${container.equipmentId}/authority-actions`, signal, {
          ...input, requestId: retry.current.requestId,
        })
        if (!record(result) || typeof result.transactionHash !== 'string' || !/^0x[\da-f]{64}$/i.test(result.transactionHash)) {
          throw new Error('Could not confirm submission. Retry with the same values to check this request.')
        }
        const hash = result.transactionHash.toLowerCase()
        setStatus(`Submitted ${hash.slice(0, 10)}… · Waiting for finality`)
        for (let i = 0; i < 30 && !signal.aborted; i++) {
          const state = await loadCustodyHistory(container.equipmentId, signal)
          if (state.status === 'ready' && state.container.history.some(event => event.transactionHash.toLowerCase() === hash)) return ''
          await new Promise(resolve => setTimeout(resolve, 1500))
        }
        throw new Error('Finality is still pending. Retry with the same values to check this transaction.')
      } catch (error) {
        if (error instanceof PilotError && ['network', 'uncertain'].includes(error.code)) {
          throw new Error('Could not confirm submission. Retry with the same values to check this request.')
        }
        throw error
      } finally {
        if (!signal.aborted) setStatus('')
      }
    }}>
      <p className="hint">You approve this action as an employee. The organization signs it with <code>{wallet.slice(0, 6)}…{wallet.slice(-4)}</code>. No browser wallet is needed.</p>
      <label>Action<NativeSelect value={action} onChange={e => setSelected(e.target.value as AuthorityAction)}>
        {choices.map(value => <option value={value} key={value}>{actions[value][0]}</option>)}
      </NativeSelect></label>
      {action !== 'inspectionPassed' && <label>Case ID<NativeSelect key={action} name="caseId">
        {caseIDs.map(id => <option value={id} key={id}>{id}</option>)}
      </NativeSelect></label>}
      {action === 'qualifyPortCase' && <label>Severity (1–3)<NativeSelect name="severity" defaultValue="2">
        <option value="1">1</option><option value="2">2</option><option value="3">3</option>
      </NativeSelect></label>}
      <EvidenceHash key={action}/>
      {status && <p role="status">{status}</p>}
    </SaveForm>
  </EntryForm>
}
