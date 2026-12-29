import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, pbkdf2Sync, randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Only use the disposable Compose project's loopback Anvil binding.
export function execution(binding: string, signal: AbortSignal) {
  assert.match(binding, /^127\.0\.0\.1:\d+$/)
  return async (method: string, ...params: unknown[]) => {
    const response = await fetch('http://' + binding, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    const reply = await response.json()
    assert.equal(reply.error, undefined, `${method}: ${reply.error?.message}`)
    return reply.result
  }
}
type RPC = ReturnType<typeof execution>

export async function configure(directory: string, names: string[], registry: string, rpc: RPC) {
  const members: Record<string, { publicKey: string; url: string }> = {}
  for (const name of names) {
    const { privateKey } = generateKeyPairSync('ed25519')
    const { d, x } = privateKey.export({ format: 'jwk' })
    const node = join(directory, name)
    await mkdir(node)
    // The parent directory is private. Each container only mounts its own child.
    await writeFile(join(node, 'seed'), Buffer.from(d!, 'base64url').toString('base64'))
    members[name] = { publicKey: Buffer.from(x!, 'base64url').toString('base64'), url: `http://${name}:8091` }
  }
  const genesis = (await rpc('eth_getBlockByNumber', '0x0', false)).hash
  const network = { members, registry, genesis, chainId: 31337 }
  await writeFile(join(directory, 'network.json'), JSON.stringify(network))
  for (const name of names) {
    await writeFile(join(directory, name, 'node.json'), JSON.stringify({
      ...network, name, listen: ':8091', rpcURL: 'http://chain:8545', keyFile: '/config/seed', stateDir: '/tmp/votes',
    }))
  }
}

type Setup = {
  compose: (args: string[], options: {capture: true}) => Promise<string>
  binding: string
  depotURL: string; carrierURL: string; depotPassword: string; carrierPassword: string
  api: (base: string, path: string, options?: {token?: string; status?: number; body?: object}) => Promise<any>
  rpc: RPC; equipment: string; registry: { address: string }; signed: boolean; signal: AbortSignal
}

const demoPassword = 'password123'

// Only called for the disposable presentation stack. Keep the normal account
// provisioning API and its password rules unchanged.
export async function setDemoPasswords(compose: Setup['compose']) {
  for (const [org, users] of Object.entries({ depot: ['admin', 'dispatch', 'gate-clerk', 'adjudicator'], carrier: ['admin', 'rail-desk'] })) {
    const rows = users.map(user => {
      const salt = randomBytes(16)
      const hash = pbkdf2Sync(demoPassword, salt, 600_000, 32, 'sha256')
      return `('${user}',decode('${salt.toString('hex')}','hex'),decode('${hash.toString('hex')}','hex'))`
    })
    const result = await compose(['exec', '-T', org === 'depot' ? 'db' : 'carrier-db',
      'psql', '-U', 'container_tracking', '-d', 'container_tracking', '-XAtq', '-c',
      `WITH updated AS (
        UPDATE org_accounts a SET salt=v.salt, password=v.hash
        FROM (VALUES ${rows.join(',')}) AS v(username,salt,hash)
        WHERE a.org='${org}' AND a.username=v.username RETURNING a.username
      ) SELECT count(*) FROM updated`], { capture: true })
    assert.equal(result.trim(), String(users.length), `Missing ${org} presentation accounts`)
  }
}

// Local shift records use the ordinary employee API. Only the registry events
// are shared automatically; each organization keeps its own observations.
export async function seedNotes({ api, depotURL, carrierURL, carrierPassword }: Pick<Setup,
  'api' | 'depotURL' | 'carrierURL' | 'carrierPassword'>, dispatch: string, clerk: string,
  [returned, disputed, stored, pending]: string[]) {
  const login = async (username: string, password: string) =>
    (await api(carrierURL, '/organization/login', { status: 200, body: { username, password } })).token
  const { password } = await api(carrierURL, '/organization/members', {
    token: await login('admin', carrierPassword), status: 200,
    body: { username: 'rail-desk', role: 'dispatch', active: true, facilityId: '' },
  })
  const rail = await login('rail-desk', password)
  const now = Date.now()
  async function note(token: string, id: string, minutesAgo: number, kind: string,
    tripReference: string, evidenceReference: string, details: string) {
    await api(token === rail ? carrierURL : depotURL, `/containers/${id}/operations`, {
      token, body: { kind, tripReference, evidenceReference, details,
        occurredAt: new Date(now - minutesAgo * 60000).toISOString() },
    })
  }
  await note(clerk, returned, 48, 'empty_returned', 'RETURN-42', 'EIR-1042',
    'Empty unit received at lane 3. The driver handed over the interchange receipt.')
  await note(clerk, returned, 32, 'inspected', 'RETURN-42', 'CHK-1042',
    'Floor dry, door seals intact. Both locking bars move freely.')
  await note(dispatch, returned, 12, 'allocated', 'RETURN-42', 'BOOK-284',
    'Assigned to the rail shuttle. Check the driver’s booking at the exit gate.')
  await note(rail, returned, 18, 'document_recorded', 'RETURN-42', 'SLOT-284',
    'Bay 6 reserved for the empty return. Awaiting the depot’s signed gate-out report.')
  await note(clerk, disputed, 95, 'damage_reported', 'INBOUND-68', 'PHOTO-668',
    'The right door seal is split. The seal number differs from the manifest by one digit.')
  await note(dispatch, disputed, 70, 'document_recorded', 'INBOUND-68', 'CASE-668',
    'Seal photos and the original manifest were sent for independent review. Keep the unit in the inspection lane.')
  await note(rail, disputed, 55, 'document_recorded', 'INBOUND-68', 'HOLD-668',
    'Collection suspended after the seal discrepancy. Do not issue a replacement pickup slot until clearance.')
  await note(clerk, stored, 80, 'unloaded', 'INBOUND-69', 'LIFT-269',
    'Discharged from MV Atlas at berth 2. The lift team reported no visible damage.')
  await note(clerk, stored, 58, 'stored', 'INBOUND-69', 'YARD-A14',
    'Placed in yard A, row 14, ground tier. Keep the doors accessible for inspection.')
  await note(rail, stored, 35, 'document_recorded', 'INBOUND-69', 'BOOK-269',
    'Received the provisional rail booking. Confirm the loading window after inspection.')
  await note(dispatch, pending, 26, 'document_recorded', 'HANDOVER-70', 'EIR-1070',
    'The incoming terminal has the interchange receipt. Custody stays with the current operator until acceptance.')
  await note(rail, pending, 15, 'allocated', 'HANDOVER-70', 'SLOT-170',
    'Reserved a provisional collection slot. Wait for the terminal to accept custody before sending the truck.')
}

export async function seed({ depotURL, carrierURL, api, rpc, equipment, registry, signed, signal, depotPassword, carrierPassword, compose, binding }: Setup) {
  const [owner, vessel, terminal, carrier, recipient, inspector] = await rpc('eth_accounts')
  let height = 0
  async function send(id: string, from: string, action: string, addresses: string[] = [], proof?: string) {
    const evidence = proof && '0x' + createHash('sha256').update(id + proof).digest('hex')
    const tx = await api(depotURL, `/containers/${id}/transaction`, { body: { action, addresses, evidence }, status: 200 })
    assert.equal(tx.to.toLowerCase(), registry.address.toLowerCase())
    const hash = await rpc('eth_sendTransaction', { ...tx, from, gas: '0x2dc6c0' })
    for (let i = 0; i < 100; i++) {
      const receipt = await rpc('eth_getTransactionReceipt', hash)
      if (receipt) {
        assert.equal(Number(receipt.status), 1, action)
        height = Number(receipt.blockNumber)
        return
      }
      await delay(100, undefined, { signal })
    }
    throw new Error(`No receipt for ${action}`)
  }
  async function handover(id: string, from: string, to: string) {
    await send(id, from, 'proposeCustody', [to])
    await send(id, to, 'acceptCustody')
  }
  async function store(id: string) {
    await send(id, vessel, 'vesselArrival', [terminal, recipient], 'manifest')
    await handover(id, vessel, terminal)
    await send(id, terminal, 'terminalReceipt', [], 'receipt')
    await send(id, terminal, 'portStorage', [], 'yard A')
  }
  const [disputed, stored, pending] = ['MSCU1234568', 'MSCU1234569', 'MSCU1234570']
    .map(number => '0x' + Buffer.from(number).toString('hex').padEnd(64, '0'))
  console.log('Registering equipment and recording custody, customs release and return…')
  // Backdate the start so the simulated free periods end just before the live trip.
  const latest = await rpc('eth_getBlockByNumber', 'latest', false)
  const start = Math.floor(Date.now() / 1000) - 5 * 3600
  if (start > Number(latest.timestamp)) await rpc('evm_setNextBlockTimestamp', start)
  for (const id of [disputed, stored, pending]) await send(id, owner, 'register', [owner, vessel])
  await store(equipment)
  await send(equipment, inspector, 'inspectionPassed', [], 'seal intact')
  await send(equipment, inspector, 'authorizePortExit', [carrier], 'release')
  await handover(equipment, terminal, carrier)
  await rpc('evm_increaseTime', 3601)
  await send(equipment, carrier, 'portExit', [], 'release')
  await send(equipment, recipient, 'portDelivery', [], 'delivery')
  await rpc('evm_increaseTime', 7201)
  await handover(equipment, carrier, terminal)
  await send(equipment, terminal, 'emptyReturn', [], 'return')
  await send(pending, vessel, 'proposeCustody', [terminal])
  await store(stored)
  await store(disputed)
  await send(disputed, inspector, 'inspectionFailed', [], 'damaged seal')
  await send(disputed, recipient, 'portDispute', [], 'seal dispute')

  console.log(`Waiting for both organizations to verify block #${height}…`)
  const tips = await Promise.all([depotURL, carrierURL].map(async base => {
    const end = Date.now() + 120000
    while (Date.now() < end) {
      const status = await api(base, '/finality')
      if (status.finalized.height === height) {
        if (signed) {
          assert.equal(status.verified, true)
          assert.equal(status.certificate.candidate.mode, 'critical')
          assert.equal(status.certificate.votes.length, 4)
        } else assert.equal(status.certificate.policy.mode, 'critical')
        assert.equal((await api(base, '/containers')).containers.length, 4)
        assert.deepEqual(await api(base, `/containers/${equipment}/port/1/fees`), {demurrage: '120', detention: '80'})
        return status.finalized.hash
      }
      await delay(750, undefined, { signal })
    }
    throw new Error(`Finality stalled at ${base}`)
  }))
  assert.equal(tips[0], tips[1])

  const login = async (username: string, password: string) =>
    (await api(depotURL, '/organization/login', { status: 200, body: { username, password } })).token
  const token = await login('admin', depotPassword)
  const invite = async (username: string, role: string, facilityId = '') =>
    (await api(depotURL, '/organization/members', { token, status: 200, body: { username, role, facilityId, active: true } })).password
  const clerk = await invite('gate-clerk', 'reporter', 'north-depot')
  const dispatch = await invite('dispatch', 'dispatch')
  await invite('adjudicator', 'adjudicator')
  const dispatcher = await login('dispatch', dispatch)
  await seedNotes({ api, depotURL, carrierURL, carrierPassword },
    dispatcher, await login('gate-clerk', clerk), [equipment, disputed, stored, pending])
  await api(depotURL, '/movements', {
    token: dispatcher,
    body: { equipmentId: equipment, originId: 'north-depot', destinationId: 'rail-terminal',
      mode: 'road', loadState: 'empty', dispatchReference: 'RETURN-42' },
  })
  await setDemoPasswords(compose)
  return `
PORTLINE   /   ${signed ? '4 standalone validators · signed certificates' : 'Local simulator · 3 ports per API'}
Two apps · private databases · shared Anvil registry
Both verified #${height} ${tips[0].slice(0, 14)}…   CRITICAL · open seal dispute
Demo password for all seeded accounts: ${demoPassword}
Anvil RPC: http://${binding}   Chain ID: 31337
Port authority wallet: ${inspector}

1  North Depot  ${depotURL}/dashboard
   gate-clerk   Report gate-out
   dispatch     Plan a trip
   admin        Manage staff
   adjudicator  Resolve port cases

2  Intermodal Carrier  ${carrierURL}/dashboard
   admin        Import report
   rail-desk    Carrier dispatch

MSCU1234567   Closed · 120 + 80 units · empty road trip RETURN-42 ready
MSCU1234568   Open dispute · progression blocked
MSCU1234569   In storage · awaiting inspection
MSCU1234570   Proposed handover · awaiting acceptance

Sign in as gate-clerk at North Depot → RETURN-42 → Facility reports.
Report gate-out, then Share gate-out → Prepare report package → Copy package.
Copy it to Carrier admin → same container → Import partner report.
Run just accounts privately to show these logins again. Stop with Ctrl+C.
`
}
