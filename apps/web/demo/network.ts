import { execFileSync } from 'node:child_process'

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const projects = new Map<string, Map<string, string>>()
const running = docker('ps', '--filter', 'label=portline.presentation',
  '--format', '{{.ID}} {{.Label "com.docker.compose.project"}} {{.Label "portline.presentation"}}')
for (const line of running.split('\n').filter(Boolean)) {
  const [id, project, site] = line.split(' ')
  const address = docker('port', id, '5173/tcp')
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Expected a loopback demo URL')
  if (!projects.has(project)) projects.set(project, new Map())
  projects.get(project)!.set(site, `http://${address}`)
}
if (!projects.size) {
  console.error('No presentation running. Start just demo or just demo-sim in another terminal.')
  process.exitCode = 1
}
for (const [project, sites] of projects) {
  console.log(`\nLIVE   ${project}`)
  try {
    const tips = await Promise.all(['depot', 'carrier'].map(async site => {
      const url = sites.get(site)
      if (!url) throw new Error(`${site} is offline`)
      const response = await fetch(url + '/api/finality', { signal: AbortSignal.timeout(10000), redirect: 'error' })
      if (!response.ok) throw new Error(`${site}: HTTP ${response.status}`)
      return response.json()
    }))
    for (const [i, tip] of tips.entries()) {
      const cert = tip.certificate
      if (!cert) throw new Error('No finalized certificate yet')
      const signed = tip.source === 'validator'
      const mode = signed ? cert.candidate.mode : cert.policy.mode
      const voters: string[] = signed ? cert.votes.map((v: {validator: string}) => v.validator) : cert.voters
      const proof = signed ? (tip.verified ? 'Verified signatures' : 'Unverified') : 'Simulated votes'
      console.log(`${i ? 'Intermodal Carrier' : 'North Depot'}   ${sites.get(i ? 'carrier' : 'depot')}/dashboard`)
      console.log(`  #${tip.finalized.height}  ${tip.finalized.hash.slice(0, 18)}…   ${mode.toUpperCase()}`)
      console.log(`  ${proof} (${voters.length}): ${voters.join(', ')}`)
    }
    const [a, b] = tips.map(t => t.finalized)
    console.log(a.height === b.height && a.hash === b.hash
      ? 'AGREEMENT   Both APIs report the same finalized block.'
      : 'DIFFERENT TIPS   One API may still be catching up. Run just network again.')
  } catch (error) {
    console.error((error as Error).message + '. Wait for startup or check the demo terminal.')
    process.exitCode = 1
  }
}
