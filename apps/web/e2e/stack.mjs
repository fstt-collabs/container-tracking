import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { run } from './process.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const composeFile = fileURLToPath(new URL('../../../compose.yaml', import.meta.url))
const exampleEnv = fileURLToPath(new URL('../../../.env.example', import.meta.url))

export function demoStack(signal) {
  const project = 'traceability-e2e-' + randomUUID().slice(0, 12)
  const options = ['compose', '--project-name', project, '--file', composeFile, '--env-file', exampleEnv]
  const env = { ...process.env, CONTAINER_REGISTRY_ADDRESS: '' }
  const compose = (args, settings = {}) =>
    run('docker', [...options, ...args], { cwd: root, env, signal, ...settings })

  return { project, env, compose }
}
