import { latestPortMilestone, orderedCustodyHistory, type CustodyHistoryView } from './custody-history-data.ts'

export type Terms = {
  terminal: string; carrier: string; recipient: string
  receivedAt?: string; exitedAt?: string
  demurrage: string; detention: string; demurrageDeadline?: string; detentionDeadline?: string
}

export async function terms(id: string, cycle: string, signal: AbortSignal): Promise<Terms> {
  const response = await fetch(`/api/containers/${id}/port/${cycle}/fees?cycle=true`, { signal, redirect: 'error' })
  if (!response.ok) throw new Error('Fees unavailable')
  const t = await response.json()
  if (![t.demurrage, t.detention].every(v => typeof v === 'string' && /^\d+$/.test(v)) ||
    ![t.terminal, t.recipient, t.carrier].every(v => /^0x[\da-f]{40}$/i.test(v))) throw new Error('Invalid cycle')
  return t
}

export function deadline(value?: string) {
  return value ? new Date(Number(value) * 1000).toUTCString() : 'Not started'
}

export function portState(c: CustodyHistoryView, t?: Terms) {
  const stage = latestPortMilestone(c.history)
  const cycle = stage?.port?.cycle
  const open = new Map<string, string>()
  const qualified = new Set<string>()
  let incidents = 0
  for (const e of orderedCustodyHistory(c.history)) {
    if (!e.port?.caseId || e.port.cycle !== cycle) continue
    const id = e.port.caseId
    if (e.type === 'port-incident' || e.type === 'port-dispute') {
      open.set(id, e.type === 'port-incident' ? 'Incident' : 'Dispute')
      incidents++
    }
    if (e.type === 'port-case-qualified') qualified.add(id)
    if (e.type === 'port-case-upheld' || e.type === 'port-case-dismissed') open.delete(id)
  }
  function handover(to: string | undefined, name: string, next: string) {
    if (!to) return `Check ${name} custody before proceeding.`
    if (to === c.custodian.toLowerCase()) return next
    return c.pendingRecipient?.toLowerCase() === to ? `${name}: accept the handover.` : `Custodian: propose handover to ${name} (${to.slice(0, 8)}…).`
  }
  function guidance() {
    if (c.lifecycle?.retired) return 'Retired · No further operations.'
    if (open.size) return 'Progress blocked · Independent authority: ' + [...open].map(([id, kind]) =>
      `${qualified.has(id) ? 'resolve' : 'qualify'} ${kind.toLowerCase()} #${id}`).join(', ') + '.'
    if (c.lifecycle?.held) return 'Progress blocked · Owner must clear the hold.'
    switch (stage?.type) {
      case 'vessel-arrived': return handover(t?.terminal, 'terminal', 'Terminal: confirm receipt.')
      case 'terminal-received': return 'Terminal: record the storage location.'
      case 'port-storage': return 'Port authority: record the inspection result.'
      case 'port-inspection-failed': return 'Exit blocked · Correct the issue and repeat inspection.'
      case 'port-inspection-passed': return 'Customs: authorize a carrier and release document.'
      case 'port-exit-authorized': return handover(t?.carrier, 'carrier', 'Carrier: submit the authorized document hash at exit.')
      case 'port-exited': return 'Recipient: confirm delivery.'
      case 'port-delivered': return handover(t?.terminal, 'terminal', 'Terminal: confirm empty return to close.')
      case 'port-cycle-closed': return 'Closed · Ready for reuse.'
      default: return c.pendingRecipient ? 'Incoming custodian: accept handover.' : 'Custodian: record vessel arrival.'
    }
  }
  const blocked = !!(open.size || c.lifecycle?.held || stage?.type === 'port-inspection-failed')
  const status = c.lifecycle?.retired ? 'Retired' : c.lifecycle?.held ? 'On hold' : open.size ? 'Case open' :
    stage?.type === 'port-inspection-failed' ? 'Inspection failed' :
    stage?.type === 'port-cycle-closed' ? 'Cycle closed' :
    c.pendingRecipient ? 'Handover pending' : stage?.type === 'port-storage' ? 'In storage' :
    stage ? 'Port cycle active' : 'Registered'
  return { stage, cycle, open, qualified, incidents, blocked, status, next: guidance() }
}
