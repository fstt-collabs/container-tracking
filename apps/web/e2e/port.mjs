import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { deployRegistry } from './registry.mjs'
import { demoStack } from './stack.mjs'
import { waitForHealth } from './local-api.mjs'
import { walkthrough } from './walkthrough.mjs'
import { arrivals } from './arrivals.mjs'

const controller = new AbortController()
const stop = () => controller.abort()
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
const load = process.argv.includes('--load')
const stack = demoStack(controller.signal, load ? {
  extraCompose: fileURLToPath(new URL('../../../compose.arrivals.yaml', import.meta.url)),
} : {})
const browser = process.argv.includes('--browser')
let tour
const rpcURL = 'http://127.0.0.1:8545'
let executionURL
const cast = (...args) => stack.compose(['exec', '-T', 'chain', 'cast', ...args], { capture: true })
const rpcReply = async (method, params) => {
  const response = await fetch(executionURL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
  })
  assert.equal(response.status, 200)
  return response.json()
}
const rpc = async (method, ...params) => {
  const reply = await rpcReply(method, params)
  assert.equal(reply.error, undefined, method)
  return reply.result
}
async function waitForReceipt(hash) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const receipt = await rpc('eth_getTransactionReceipt', hash)
    if (receipt) return receipt
    await delay(100, undefined, { signal: controller.signal })
  }
  throw new Error('No transaction receipt for ' + hash)
}
const evidence = value => '0x' + createHash('sha256').update(value).digest('hex')
let base
async function api(path, data) {
  if (!base) return JSON.parse(await stack.compose(['exec', '-T', 'api', 'curl', '-fsS',
    ...(data ? ['--json', JSON.stringify(data)] : []), 'http://127.0.0.1:8080/api' + path], { capture: true }))
  const response = await fetch(base + '/api' + path, {
    ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
  })
  assert.ok(response.ok, `${path}: ${response.status}`)
  return response.json()
}

async function run() {
  await stack.startInfrastructure()
  executionURL = 'http://' + await stack.compose(['port', 'chain', '8545'], { capture: true })
  const registry = await deployRegistry(stack.compose)
  const [, vessel, terminal, carrier, recipient, inspector, outsider] = await rpc('eth_accounts')
  const owner = registry.registrar
  stack.env.CONTAINER_REGISTRY_ADDRESS = registry.address
  let credits
  if (browser) {
    credits = (await deployRegistry(stack.compose, 'LogisticsCredits')).address
    stack.env.LOGISTICS_CREDITS_ADDRESS = credits
    await stack.startApplication(registry.address)
    base = await stack.webURL()
    await waitForHealth(base, controller.signal)
  } else if (load) {
    await stack.compose(['up', '-d', 'api'])
    base = 'http://' + await stack.compose(['port', 'api', '8080'], { capture: true })
    await waitForHealth(base, controller.signal)
  } else {
    await stack.compose(['up', '-d', 'api'])
    // A cold Go module/build cache can outlast Compose's initial health window.
    await stack.compose(['exec', '-T', 'api', 'curl', '-fs', '--retry', '150', '--retry-delay', '2',
      '--retry-connrefused', '--max-time', '5', '--retry-max-time', '300', 'http://127.0.0.1:8080/api/health'], { capture: true })
  }

  const admin = (signature, ...args) => cast('send', '--rpc-url', rpcURL, '--from', owner, '--unlocked',
    registry.address, signature, ...args)
  await admin('setPortAuthority(address,bool)', inspector, 'true')
  await admin('setPortTariff(uint32,uint32,uint64,uint64)', '3600', '7200', '120', '80')

  const equipment = await cast('format-bytes32-string', 'MSCU1234567')
  const other = await cast('format-bytes32-string', 'MSCU1234568')
  const path = '/containers/' + equipment
  const prepare = (action, extra = {}, target = path) => api(target + '/transaction', { action, addresses: [], ...extra })
  const progress = async (height, mode) => {
    let status = await api('/finality')
    while (status.finalized.height < height) {
      status = await api('/finality/round', { proposer: 'north-port' })
      assert.equal(status.outcome, 'finalized')
    }
    assert.equal(status.certificate.policy.mode, mode)
    console.log(`Block ${height} · ${mode} · ${status.certificate.voters.length} votes`)
  }
  const submit = async (from, action, extra, mode, target) => {
    const tx = await prepare(action, extra, target)
    if (tour) return tour.submit(from, action, extra, mode, tx)
    const hash = await rpc('eth_sendTransaction', { from, ...tx, gas: '0x2dc6c0' })
    const receipt = await waitForReceipt(hash)
    assert.equal(Number(receipt.status), 1, action)
    await progress(Number(receipt.blockNumber), mode)
  }
  if (load) {
    await progress(Number(await rpc('eth_blockNumber')), 'routine')
    return arrivals({ api, rpc, progress, prepare, owner, vessel, terminal, recipient })
  }
  const denied = async (from, action, extra, signature) => {
    const tx = await prepare(action, extra)
    const reply = await rpcReply('eth_call', [{ from, ...tx }, 'latest'])
    assert.equal(reply.error?.data, await cast('sig', signature), action)
    console.log(`Rejected ${action}: ${signature}`)
  }
  const proof = text => ({ evidence: evidence(text) })
  const handover = async (from, to) => {
    await submit(from, 'proposeCustody', { addresses: [to] }, 'transfer')
    await submit(to, 'acceptCustody', {}, 'transfer')
  }

  await submit(owner, 'register', { addresses: [owner, vessel] }, 'routine')
  await submit(owner, 'register', { addresses: [owner, vessel] }, 'routine', '/containers/' + other)
  await submit(vessel, 'proposeCustody', { addresses: [terminal] }, 'transfer', '/containers/' + other)
  await submit(terminal, 'acceptCustody', {}, 'transfer', '/containers/' + other)
  if (browser) {
    tour = await walkthrough({ base, path, rpc, progress, waitForReceipt, credits, controller,
      roles: { owner, vessel, terminal, carrier, recipient, inspector } })
    await tour.start()
  }
  await submit(vessel, 'vesselArrival', { addresses: [terminal, recipient], ...proof('vessel manifest') }, 'routine')
  await denied(outsider, 'proposeCustody', { addresses: [outsider] }, 'Unauthorized()')
  await submit(vessel, 'proposeCustody', { addresses: [terminal] }, 'transfer')
  await denied(vessel, 'proposeCustody', { addresses: [outsider] }, 'PortBlocked()')
  await denied(terminal, 'terminalReceipt', proof('receipt before custody'), 'PortUnauthorized()')
  await submit(terminal, 'acceptCustody', {}, 'transfer')
  await submit(terminal, 'terminalReceipt', proof('terminal receipt'), 'transfer')
  await submit(terminal, 'portStorage', proof('yard location'), 'routine')
  await submit(inspector, 'inspectionFailed', proof('damaged seal'), 'critical')
  await denied(inspector, 'authorizePortExit', { addresses: [carrier], ...proof('release before successful inspection') }, 'InvalidPortStage()')
  await submit(terminal, 'portIncident', proof('seal incident'), 'critical')
  await submit(inspector, 'qualifyPortCase', { caseId: '1', severity: 2, ...proof('seal assessment') }, 'critical')
  await submit(inspector, 'upholdPortCase', { caseId: '1', ...proof('seal fixed and finding upheld') }, 'critical')
  await submit(inspector, 'inspectionPassed', proof('new seal inspected'), 'transfer')
  const release = proof('signed release document')
  await submit(inspector, 'authorizePortExit', { addresses: [carrier], ...release }, 'critical')
  await handover(terminal, carrier)
  await submit(recipient, 'portDispute', proof('damaged seal responsibility disputed'), 'critical')
  await denied(carrier, 'portExit', release, 'PortBlocked()')
  await submit(inspector, 'qualifyPortCase', { caseId: '2', severity: 1, ...proof('responsibility assessment') }, 'critical')
  await submit(inspector, 'dismissPortCase', { caseId: '2', ...proof('responsibility decision') }, 'critical')
  await denied(carrier, 'portExit', proof('modified release document'), 'InvalidEvidence()')
  await rpc('evm_increaseTime', 3601)
  await submit(carrier, 'portExit', release, 'critical')
  await denied(outsider, 'portDelivery', proof('unrelated delivery claim'), 'PortUnauthorized()')
  await submit(recipient, 'portDelivery', proof('recipient signed delivery'), 'transfer')
  await rpc('evm_increaseTime', 7201)
  await handover(carrier, terminal)
  await submit(terminal, 'emptyReturn', proof('empty returned to terminal'), 'transfer')

  const container = await api(path)
  assert.equal(container.history.at(-1).type, 'PortCycleClosed')
  assert.equal(container.history.find(event => event.type === 'PortExited').port.evidence, release.evidence)
  assert.deepEqual(await api(path + '/port/1/fees'), { demurrage: '120', detention: '80' })
  assert.equal((await api('/chain/verification')).verified, true)
  if (tour) await tour.finish()
  console.log('Port showcase passed: two registrations, signed custody, inspection, evidence and exit checks, incident and dispute resolution, delivery, closure, and finalized fees.')
}

try {
  console.log('Starting isolated port showcase ' + stack.project)
  await run()
} catch (err) {
  if (!controller.signal.aborted) {
    await stack.compose(['logs', '--tail', '20', 'api']).catch(() => {})
    throw err
  }
} finally {
  try { await tour?.close() } finally { await stack.cleanup() }
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
}
