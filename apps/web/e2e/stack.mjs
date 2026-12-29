import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { run } from './process.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const composeFile = fileURLToPath(new URL('../../../compose.yaml', import.meta.url))
const exampleEnv = fileURLToPath(new URL('../../../.env.example', import.meta.url))

export function demoStack(signal, { extraCompose, overrides } = {}) {
  const project = 'traceability-e2e-' + randomUUID().slice(0, 12)
  const options = ['compose', '--project-name', project, '--file', composeFile, '--env-file', exampleEnv]
  for (const file of [extraCompose].flat().filter(Boolean)) options.push('--file', file)
  const env = {
    ...process.env,
    WEB_PORT: '0',
    RPC_PORT: '0',
    CONTAINER_REGISTRY_ADDRESS: '',
    LOGISTICS_CREDITS_ADDRESS: '',
    CONSENSUS_SEED_PORTS: '',
    MOVEMENT_DEMO: 'true',
    CONSENSUS_MODE: 'manual',
    ...overrides,
  }
  for (const role of ['OPS', 'DISPATCH', 'DEPOT', 'TERMINAL', 'SUPERVISOR', 'SEAPORT']) {
    env['DEMO_' + role + '_TOKEN'] = randomUUID()
  }
  const compose = (args, settings = {}) =>
    run('docker', [...options, ...args], { cwd: root, env, signal, ...settings })

  async function webURL(service = 'web') {
    const binding = await compose(['port', service, '5173'], { capture: true })
    if (!/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(binding)) {
      throw new Error('Expected one published loopback port for the demo web server')
    }
    return 'http://' + binding
  }

  async function startInfrastructure(...extra) {
    await compose(['up', '-d', '--wait', '--wait-timeout', '120', 'chain', 'db', ...extra])
  }

  async function startApplication(registry, { prebuilt = false, services = [] } = {}) {
    env.CONTAINER_REGISTRY_ADDRESS = registry
    await compose(['up', '-d', prebuilt ? '--no-build' : '--build', 'api', 'web', ...services])
  }

  async function cleanup() {
    await compose(['down', '--volumes', '--remove-orphans', '--rmi', 'local'], { signal: undefined })
  }

  return { project, env, compose, webURL, startInfrastructure, startApplication, cleanup }
}
