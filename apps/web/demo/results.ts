import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const live = process.argv.includes('--live')
const saved = (name: string) => readFileSync(new URL(`../../../docs/${name}.jsonl`, import.meta.url), 'utf8')
const parse = (text: string) => text.trim().split('\n').map(line => JSON.parse(line))
const rows = parse(live ? execFileSync('docker', ['compose', 'run', '--rm', '--no-deps', '-T',
  'api', 'go', 'run', './cmd/portline-sim'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }) : saved('consensus'))
const modes = ['routine', 'transfer', 'critical']
console.log(live ? '\nLIVE SIMULATOR  /  one run per condition' : '\nSAVED EXPERIMENTS  /  30 trials per condition')
console.log('30 validators · honest proposer · simulated faults\n')
console.log('Fault                     Routine      Transfer     Critical')
for (const [kind, label] of [['healthy','Healthy'], ['crash','Offline'], ['conflicting-vote','Conflicting vote']]) {
  for (const count of kind === 'healthy' ? [0] : [3, 6, 10]) {
    const cells = modes.map(mode => {
      const r = rows.find(r => r.scenario === kind && r.mode === mode && (r.faultyValidators ?? r.faults ?? 0) === count)
      if (!r) throw new Error(`Missing ${mode} / ${kind} / ${count}`)
      return (live ? r.finalized ? 'Finalized' : 'Stalled' : `${r.finalized}/${r.trials}`).padEnd(13)
    })
    console.log((label + (count ? ` ${Math.round(count / 30 * 100)}%` : '')).padEnd(26) + cells.join('').trimEnd())
  }
}
console.log('\nCritical requires 24 of 30. With 10 faulty validators only 20 votes remain.')
console.log('A stall means no certificate was issued. Conflicting second votes are rejected.')
if (live) {
  const split = rows.find(r => r.scenario === 'split-round-recovery')
  const changes = rows.filter(r => r.scenario === 'membership-and-reputation')
  const flagged = changes[0].reputation.find((r: {quarantinedThrough?: number}) => r.quarantinedThrough)
  const last = changes.at(-1)
  console.log(`\nPartition   2 + 2 split → healed round ${split.certificate.proposal.round} → ${split.finalized ? 'finalized' : 'stalled'}`)
  console.log(`Membership  ${changes[0].validators} → ${last.validators} validators`)
  console.log(`Trust       ${flagged.port} score 80 → ${flagged.score}; quarantined through #${flagged.quarantinedThrough}`)
  console.log(`Recovery    ${last.certificate.proposal.proposer} proposed block #${last.certificate.proposal.block.height}`)
} else {
  console.log('\nHealthy simulator        Median       p95      Vote deliveries')
  for (const r of rows.filter(r => r.scenario === 'healthy')) {
    console.log(`${r.mode.padEnd(22)}${(r.finalityP50Us/1000).toFixed(2).padStart(8)} ms  ${(r.finalityP95Us/1000).toFixed(2).padStart(7)} ms   ${r.meanVoteDeliveries}`)
  }
  const transitions = rows.find(r => r.scenario === 'transitions')
  console.log(`\n${transitions.finalized} blocks finalized across ${transitions.modeSwitches} mode changes and ${transitions.membershipChanges} membership changes.`)
  for (const r of rows.filter(r => r.firstSixProposalShare !== undefined)) {
    console.log(`${r.scenario.padEnd(13)} First six ports proposed ${(100*r.firstSixProposalShare).toFixed(1)}% · Jain fairness ${r.proposerJain.toFixed(3)}`)
  }
  console.log('Poor findings reduce exposure to those six proposers and concentrate selection elsewhere.')
  console.log('\nAnvil arrivals · median of three local batches per size')
  const batches = parse(saved('arrivals'))
  for (const size of new Set<number>(batches.map(r => r.size))) {
    const group = batches.filter(r => r.size === size)
    const median = (key: string) => group.map(r => r[key]).sort((a,b) => a-b)[Math.floor(group.length/2)].toFixed(1)
    console.log(`${String(size).padStart(2)} arrivals   ${median('finalityMs').padStart(6)} ms to finality   ${median('finalizedTPS').padStart(6)} TPS`)
  }
  console.log('\nLocal measurements only. See docs/demonstration.md for assumptions and raw data.')
}
