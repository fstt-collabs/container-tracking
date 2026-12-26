import { fileURLToPath } from 'node:url'

const contracts = fileURLToPath(new URL('../../../contracts', import.meta.url))
const rpc = ['--rpc-url', 'http://127.0.0.1:8545']

export async function deployRegistry(compose) {
  const cast = async args => JSON.parse(await compose(
    ['exec', '-T', 'chain', 'cast', ...args], { capture: true },
  ))
  const [registrar, outgoing, incoming] = await cast(['rpc', ...rpc, 'eth_accounts'])
  if (![registrar, outgoing, incoming].every(account => /^0x[0-9a-f]{40}$/i.test(account))) {
    throw new Error('Expected three unlocked accounts on the disposable Anvil node')
  }

  const deployment = JSON.parse(await compose([
    'run', '--rm', '--no-deps', '-T', '--entrypoint', 'forge',
    '--volume', contracts + ':/registry:ro', 'chain',
    'create', 'src/ContainerRegistry.sol:ContainerRegistry', '--root', '/registry',
    '--out', '/tmp/registry-out', '--cache-path', '/tmp/registry-cache',
    '--rpc-url', 'http://chain:8545', '--from', registrar, '--unlocked', '--broadcast', '--json',
  ], { capture: true }))
  const address = deployment.deployedTo
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Foundry did not return a deployed registry address')
  return { address, cast, registrar, outgoing, incoming }
}
