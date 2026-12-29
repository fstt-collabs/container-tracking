import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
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
  depotURL: string; carrierURL: string; depotPassword: string; carrierPassword: string
  api: (base: string, path: string, options?: {token?: string; status?: number; body?: object}) => Promise<any>
  rpc: RPC; equipment: string; registry: { address: string }; signed: boolean; signal: AbortSignal
}

export async function seed({ depotURL, carrierURL, api, rpc, equipment, registry, signed, signal, depotPassword, carrierPassword }: Setup) {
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
  await api(depotURL, '/movements', {
    token: await login('dispatch', dispatch),
    body: { equipmentId: equipment, originId: 'north-depot', destinationId: 'rail-terminal',
      mode: 'road', loadState: 'empty', dispatchReference: 'RETURN-42' },
  })
  console.log(`
PORTLINE   /   ${signed ? '4 standalone validators · signed certificates' : 'Local simulator · 3 ports per API'}
Two apps · private databases · shared Anvil registry
Both verified #${height} ${tips[0].slice(0, 14)}…   CRITICAL · open seal dispute

1  North Depot           ${depotURL}/dashboard
   gate-clerk   ${clerk}
   dispatch     ${dispatch}
   admin        ${depotPassword}

2  Intermodal Carrier    ${carrierURL}/dashboard
   admin        ${carrierPassword}

MSCU1234567   Closed · 120 + 80 units · empty road trip RETURN-42 ready
MSCU1234568   Open dispute · progression blocked
MSCU1234569   In storage · awaiting inspection
MSCU1234570   Proposed handover · awaiting acceptance

Sign in as gate-clerk at North Depot → MSCU1234567 → Facility reports.
Report gate-out, then Share gate-out → Prepare report package.
Copy it to Carrier admin → same container → Import partner report.
In another terminal: just network     |     just results
`)
}
