import { fileURLToPath } from 'node:url'

const contracts = fileURLToPath(new URL('../../../contracts', import.meta.url))
const rpc = ['--rpc-url', 'http://127.0.0.1:8545']
const registryEvents = {
  'register(bytes32,address,address)': 'ContainerRegistered(bytes32,address,address)',
  'proposeCustodyTransfer(bytes32,address)': 'CustodyTransferProposed(bytes32,address,address)',
  'acceptCustodyTransfer(bytes32)': 'CustodyTransferAccepted(bytes32,address,address)',
  'transferFrom(address,address,uint256)': 'LifecycleChanged(bytes32,uint8,address)',
  'setHold(bytes32,bool)': 'LifecycleChanged(bytes32,uint8,address)',
}

export async function deployRegistry(compose, contract = 'ContainerRegistry') {
  const runCast = args => compose(
    ['exec', '-T', 'chain', 'cast', ...args], { capture: true },
  )
  const cast = async args => JSON.parse(await runCast(args))
  const [registrar, outgoing, incoming] = await cast(['rpc', ...rpc, 'eth_accounts'])
  if (![registrar, outgoing, incoming].every(account => /^0x[0-9a-f]{40}$/i.test(account))) {
    throw new Error('Expected three unlocked accounts on the disposable Anvil node')
  }

  const deployment = JSON.parse(await compose([
    'run', '--rm', '--no-deps', '-T', '--entrypoint', 'forge',
    '--volume', contracts + ':/registry:ro', 'chain',
    'create', `src/${contract}.sol:${contract}`, '--root', '/registry',
    '--out', '/tmp/registry-out', '--cache-path', '/tmp/registry-cache',
    '--rpc-url', 'http://chain:8545', '--from', registrar, '--unlocked', '--broadcast', '--json',
  ], { capture: true }))
  const address = deployment.deployedTo
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Foundry did not return a deployed registry address')
  async function send(from, signature, ...values) {
    const event = registryEvents[signature]
    if (!event) throw new Error('No registry event configured for ' + signature)
    const topic = await runCast(['keccak', event])
    const receipt = await cast(['send', ...rpc, '--from', from, '--unlocked', '--json', address, signature, ...values])
    const blockNumber = Number(receipt.blockNumber)
    const logs = receipt.logs?.filter(log =>
      log.address?.toLowerCase() === address.toLowerCase() && log.topics?.[0] === topic,
    )
    if (Number(receipt.status) !== 1 || !Number.isSafeInteger(blockNumber) || blockNumber < 1 ||
        !/^0x[0-9a-f]{64}$/i.test(receipt.transactionHash) || logs?.length !== 1) {
      throw new Error('Invalid transaction receipt for ' + signature)
    }
    return { blockNumber, logIndex: Number(logs[0].logIndex), transactionHash: receipt.transactionHash }
  }

  return {
    address, registrar, outgoing, incoming, send,
    blockNumber: () => cast(['block-number', ...rpc]),
  }
}

export async function registerContainer(registry) {
  const number = 'MSCU1234567'
  const equipmentId = '0x' + Buffer.from(number, 'ascii').toString('hex').padEnd(64, '0')
  const receipt = await registry.send(
    registry.registrar, 'register(bytes32,address,address)', equipmentId, registry.registrar, registry.outgoing,
  )
  const proposal = await registry.send(
    registry.outgoing, 'proposeCustodyTransfer(bytes32,address)', equipmentId, registry.incoming,
  )
  const acceptance = await registry.send(registry.incoming, 'acceptCustodyTransfer(bytes32)', equipmentId)
  return {
    number, equipmentId,
    owner: registry.registrar.toLowerCase(),
    custodian: registry.incoming.toLowerCase(),
    history: [receipt, proposal, acceptance],
  }
}
