import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { finalizeThrough, waitForHealth } from './local-api.mjs'
import { deployRegistry } from './registry.mjs'
import { demoStack } from './stack.mjs'

const overlay = fileURLToPath(new URL('../../../compose.organizations.yaml', import.meta.url))
const number = 'MSCU1234567'
const equipment = '0x' + Buffer.from(number, 'ascii').toString('hex').padEnd(64, '0')
const detailPath = '/containers/' + equipment
const exchangePath = detailPath + '/shared-gates'
const present = process.argv.includes('--present')
const signed = present && !process.argv.includes('--sim')
const serve = present || process.argv.includes('--serve')
const validators = signed ? ['north', 'south', 'east', 'west'] : []
const overlays = [overlay]
if (present) overlays.push(fileURLToPath(new URL('../../../compose.presentation.yaml', import.meta.url)))
if (signed) overlays.push(fileURLToPath(new URL('../../../compose.validators.yaml', import.meta.url)))
const { chromium, expect } = serve ? {} : await import('@playwright/test')

function demoOrganization(name) {
  const { privateKey } = generateKeyPairSync('ed25519')
  const { d, x } = privateKey.export({ format: 'jwk' })
  return {
    name, privateKey,
    password: randomBytes(24).toString('base64url'),
    seed: Buffer.from(d, 'base64url').toString('base64'),
    reportKeys: { demo: Buffer.from(x, 'base64url').toString('base64') },
  }
}

async function api(base, path, { token, body, status = body ? 201 : 200 } = {}) {
  const response = await fetch(base + '/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  })
  const data = await response.json()
  assert.equal(response.status, status, path + ': ' + (data.message ?? 'unexpected status'))
  return data
}

function login(base, username, password, status) {
  return api(base, '/organization/login', { body: { username, password }, status: status ?? 200 })
}

async function uiLogin(page, username, password) {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Username').fill(username)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: username, exact: true })).toBeVisible()
}

async function verify({ depotURL, carrierURL, depot, carrier, registry, signal }) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(12_000)
    await page.goto(depotURL + detailPath)
    await uiLogin(page, 'admin', depot.password)
    await page.getByRole('button', { name: 'admin', exact: true }).click()
    await page.getByRole('dialog', { name: depot.name }).getByRole('button', { name: 'Manage employees' }).click()
    const members = page.getByRole('dialog', { name: 'Manage employees' })
    await members.getByLabel('New username').fill('gate-clerk')
    await members.getByRole('combobox', { name: 'Role', exact: true }).selectOption('reporter')
    await members.getByRole('combobox', { name: 'Facility', exact: true }).selectOption('north-depot')
    await members.getByRole('button', { name: 'Generate employee password' }).click()
    const generated = members.getByRole('textbox', { name: 'Generated password' })
    await expect(generated).toHaveValue(/.+/)
    const password = await generated.inputValue()
    const { token: clerk } = await login(depotURL, 'gate-clerk', password)
    await login(carrierURL, 'gate-clerk', password, 401)

    const { token: admin } = await login(depotURL, 'admin', depot.password)
    const { token: partner } = await login(carrierURL, 'admin', carrier.password)
    const assignment = { role: 'dispatch', facilityId: '', active: true }
    const { password: dispatcherPassword } = await api(depotURL, '/organization/members', {
      token: admin, body: { username: 'dispatch', ...assignment }, status: 200,
    })
    const { token: dispatch } = await login(depotURL, 'dispatch', dispatcherPassword)
    const leg = await api(depotURL, '/movements', {
      token: dispatch, body: { equipmentId: equipment, originId: 'north-depot', destinationId: 'rail-terminal', mode: 'road' },
    })
    assert.ok(leg.sharedLegId)

    await page.reload()
    await uiLogin(page, 'gate-clerk', password)
    await page.getByRole('button', { name: 'Report gate-out' }).click()
    await page.getByLabel('Occurrence time').fill('2026-12-20T08:00:00')
    await page.getByRole('textbox', { name: 'Description (optional)' }).fill('Seal checked at lane 4')
    await page.getByRole('button', { name: 'Save gate-out' }).click()
    await expect(page.locator('.event-note')).toContainText('Seal checked at lane 4')
    await expect(page.getByRole('button', { name: 'Share gate-out' })).toBeVisible()
    await page.getByRole('button', { name: 'Share gate-out' }).click()
    await page.getByRole('button', { name: 'Prepare report package' }).click()
    const packageInput = page.getByRole('textbox', { name: 'Signed report package' })
    await expect(packageInput).toHaveValue(/"signature"/)
    const envelope = JSON.parse(await packageInput.inputValue())
    assert.equal(envelope.report.sharedLegId, leg.sharedLegId)
    assert.ok(!JSON.stringify(envelope).includes('gate-clerk'))
    assert.ok(!JSON.stringify(envelope).includes('Seal checked at lane 4'))

    const unapproved = structuredClone(envelope)
    unapproved.report.organizationId = 'unapproved'
    unapproved.signature = sign(null, Buffer.from(JSON.stringify(unapproved.report)), demoOrganization('Unknown').privateKey).toString('base64')
    await api(carrierURL, exchangePath, { token: partner, body: unapproved, status: 403 })
    const tampered = structuredClone(envelope)
    tampered.report.versions[0].occurredAt = '2026-12-20T09:00:00Z'
    await api(carrierURL, exchangePath, { token: partner, body: tampered, status: 403 })
    const peer = await browser.newPage()
    await peer.goto(carrierURL + detailPath)
    await uiLogin(peer, 'admin', carrier.password)
    await peer.getByRole('button', { name: 'Import partner report' }).click()
    await peer.getByRole('textbox', { name: 'Signed report package' }).fill(JSON.stringify(envelope))
    await peer.getByRole('button', { name: 'Save partner report' }).click()
    const shared = peer.getByRole('button', { name: /Partner gate-out reported/ })
    await expect(shared).toContainText('Verified signature')

    const corrected = await api(depotURL, '/reports/' + envelope.report.versions[0].id + '/corrections', {
      token: clerk, body: { occurredAt: '2026-12-20T08:02:00Z', reason: 'Private audit note' },
    })
    const revised = await api(depotURL, exchangePath + `/${leg.id}/gate_out`, { token: clerk })
    assert.equal(revised.report.versions.at(-1).id, corrected.id)
    assert.ok(!JSON.stringify(revised).includes('Private audit note'))
    await api(carrierURL, exchangePath, { token: partner, body: revised })
    await api(carrierURL, exchangePath, { token: partner, body: envelope })
    const imported = await api(carrierURL, exchangePath, { token: partner })
    assert.deepEqual(imported.reports, [revised])

    await peer.getByRole('button', { name: 'Refresh reports' }).click()
    await expect(shared).toContainText('Corrected')
    await shared.click()
    await expect(peer.getByText('Correction to #' + corrected.correctsReportId, { exact: false })).toBeVisible()
    assert.equal((await api(carrierURL, detailPath + '/movements', { token: partner })).movements.length, 0)

    await api(depotURL, '/organization/members/gate-clerk', {
      token: admin, body: { role: 'reporter', facilityId: 'north-depot', active: false }, status: 200,
    })
    await api(depotURL, '/reports/' + corrected.id + '/corrections', {
      token: clerk, body: { occurredAt: '2026-12-20T08:03:00Z', reason: 'Revoked' }, status: 401,
    })
    await login(depotURL, 'gate-clerk', password, 401)
    await page.getByRole('button', { name: 'Refresh reports' }).click()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect(page.getByText('Gate-out reported', { exact: true })).toHaveCount(0)

    await registry.send(registry.outgoing, 'proposeCustodyTransfer(bytes32,address)', equipment, registry.incoming)
    const accepted = await registry.send(registry.incoming, 'acceptCustodyTransfer(bytes32)', equipment)
    assert.equal((await api(carrierURL, detailPath)).custodian.toLowerCase(), registry.outgoing.toLowerCase())
    await Promise.all([depotURL, carrierURL].map(base => finalizeThrough(base, accepted.blockNumber, signal, { fresh: false })))
    for (const base of [depotURL, carrierURL]) {
      assert.equal((await api(base, detailPath)).custodian.toLowerCase(), registry.incoming.toLowerCase())
      assert.equal((await api(base, '/finality')).certificate.policy.mode, 'transfer')
    }

    const priorOwner = registry.registrar.toLowerCase()
    const newOwner = registry.outgoing.toLowerCase()
    const ownership = await registry.send(
      registry.registrar, 'transferFrom(address,address,uint256)', registry.registrar, registry.outgoing, BigInt(equipment).toString(),
    )
    assert.equal((await api(carrierURL, detailPath)).owner.toLowerCase(), priorOwner)
    await Promise.all([depotURL, carrierURL].map(base => finalizeThrough(base, ownership.blockNumber, signal, { fresh: false })))
    for (const base of [depotURL, carrierURL]) {
      const detail = await api(base, detailPath)
      assert.equal(detail.owner.toLowerCase(), newOwner)
      assert.equal(detail.custodian.toLowerCase(), registry.incoming.toLowerCase())
      assert.equal(detail.history.at(-1).type, 'OwnershipTransferred')
    }

    const hold = await registry.send(registry.outgoing, 'setHold(bytes32,bool)', equipment, 'true')
    await Promise.all([depotURL, carrierURL].map(base => finalizeThrough(base, hold.blockNumber, signal, { fresh: false })))
    for (const base of [depotURL, carrierURL]) {
      const { certificate } = await api(base, '/finality')
      assert.equal(certificate.policy.mode, 'critical')
      assert.equal(certificate.voters.length, certificate.validators.length)
      assert.equal((await api(base, detailPath)).lifecycle.held, true)
      assert.equal((await api(base, '/chain/verification')).verified, true)
    }
    console.log('Passed: isolated accounts, signed reports and corrections, finalized custody and NFT ownership, and Critical hold verification')
  } finally {
    await browser.close()
  }
}

const directory = await mkdtemp(join(tmpdir(), 'portline-organizations-'))
// The private parent stays 0700. Bind-mounted public files and per-node
// directories must also be readable by the unprivileged container users.
if (present) process.umask(0o022)
const path = join(directory, 'directory.json')
const depot = demoOrganization('North Depot')
const carrier = demoOrganization('Intermodal Carrier')
const controller = new AbortController()
const stop = () => controller.abort()
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
const stack = demoStack(controller.signal, { extraCompose: overlays, overrides: {
  DEMO_NETWORK_DIR: directory, CONSENSUS_MODE: present ? 'auto' : 'manual',
  MOVEMENT_DEMO: 'false', CARRIER_WEB_PORT: '0', ORG_DIRECTORY_PATH: path,
  ORG_DEPOT_ADMIN_PASSWORD: depot.password, ORG_CARRIER_ADMIN_PASSWORD: carrier.password,
  ORG_DEPOT_REPORT_SEED: depot.seed, ORG_CARRIER_REPORT_SEED: carrier.seed,
} })

try {
  if (present) console.log('Starting two isolated organizations. Preparing images and local Anvil…')
  await writeFile(path, JSON.stringify({
    network: 'portline-local',
    organizations: Object.fromEntries(Object.entries({ depot, carrier }).map(([id, { name, reportKeys }]) => [id, { name, reportKeys }])),
    facilities: [
      { id: 'north-depot', name: 'North Depot', organizationId: 'depot' },
      { id: 'rail-terminal', name: 'Carrier Rail Terminal', organizationId: 'carrier' },
    ],
  }))
  const [build, chain] = await Promise.allSettled([
    stack.compose(['build', ...(present ? ['--quiet'] : []), 'api', 'web', ...validators.slice(0, 1)]),
    (async () => {
      await stack.startInfrastructure('carrier-db')
      const registry = await deployRegistry(stack.compose)
      const registered = await registry.send(registry.registrar, 'register(bytes32,address,address)', equipment, registry.registrar, registry.outgoing)
      return { registry, registered }
    })(),
  ])
  if (build.status === 'rejected') throw build.reason
  if (chain.status === 'rejected') throw chain.reason
  const { registry, registered } = chain.value
  const demo = present && await import('../demo/presentation.ts')
  const binding = present && await stack.compose(['port', 'chain', '8545'], { capture: true })
  const rpc = present && demo.execution(binding, controller.signal)
  if (present) {
    const key = await stack.compose(['exec', '-T', 'chain', 'cast', 'wallet', 'private-key',
      'test test test test test test test test test test test junk', '5'], { capture: true })
    assert.match(key, /^(?:0x)?[0-9a-fA-F]{64}$/)
    // Parent directory is private; the container's unprivileged UID reads the mount.
    await writeFile(join(directory, 'authority.key'), key, { mode: 0o444 })
  }
  if (signed) {
    await demo.configure(directory, validators, registry.address, rpc)
    await stack.compose(['up', '--no-build', '-d', '--wait', ...validators])
  }
  await stack.startApplication(registry.address, { prebuilt: true, services: ['carrier-api', 'carrier-web'] })
  const [depotURL, carrierURL] = await Promise.all([stack.webURL(), stack.webURL('carrier-web')])
  await Promise.all([depotURL, carrierURL].map(async base => {
    await waitForHealth(base, controller.signal)
    if (!present) await finalizeThrough(base, registered.blockNumber, controller.signal)
  }))
  if (present) {
    const [, , , , , inspector] = await rpc('eth_accounts')
    const admin = (...args) => stack.compose(['exec', '-T', 'chain', 'cast', 'send', '--rpc-url', 'http://127.0.0.1:8545',
      '--from', registry.registrar, '--unlocked', registry.address, ...args], { capture: true })
    await admin('setPortAuthority(address,bool)', inspector, 'true')
    await admin('setPortTariff(uint32,uint32,uint64,uint64)', '3600', '7200', '120', '80')
    const accounts = await demo.seed({ depotURL, carrierURL, api, rpc, equipment, registry, signed, signal: controller.signal,
      depotPassword: depot.password, carrierPassword: carrier.password, compose: stack.compose, binding })
    await writeFile(join(directory, `${stack.project}.txt`), accounts, { mode: 0o600 })
    console.log(accounts)
  }
  if (serve) {
    if (!present) {
      console.log(`North Depot: ${depotURL}${detailPath}\n  admin / ${depot.password}`)
      console.log(`Intermodal Carrier: ${carrierURL}${detailPath}\n  admin / ${carrier.password}`)
      console.log(`Registry: ${registry.address} on ${await stack.compose(['port', 'chain', '8545'], { capture: true })}`)
      console.log(`Demo custodian: ${registry.outgoing}\nDemo recipient: ${registry.incoming}`)
    }
    console.log('Press Ctrl+C to stop and remove the disposable stack.')
    if (!controller.signal.aborted) {
      // Signal handlers alone don't keep Node's event loop alive.
      const keepAlive = setInterval(() => {}, 60_000)
      try {
        await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }))
      } finally { clearInterval(keepAlive) }
    }
  } else {
    await verify({ depotURL, carrierURL, depot, carrier, registry, signal: controller.signal })
  }
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(error)
    await stack.compose(['logs', '--no-color', '--tail', '20', 'api', 'web', 'carrier-api', 'carrier-web', ...validators]).catch(() => {})
    process.exitCode = 1
  }
} finally {
  await stack.cleanup().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
  await rm(directory, { recursive: true, force: true })
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
}
