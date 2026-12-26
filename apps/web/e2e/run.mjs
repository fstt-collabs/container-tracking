import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { finalizeThrough, waitForHealth } from './local-api.mjs'
import { run } from './process.mjs'
import { deployRegistry, registerContainer } from './registry.mjs'
import { demoStack } from './stack.mjs'

const web = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)

async function verify(signal) {
  const stack = demoStack(signal)
  console.log('Starting isolated demo project ' + stack.project)
  let failure
  try {
    await stack.startInfrastructure()
    const registry = await deployRegistry(stack.compose)
    const container = await registerContainer(registry)
    await stack.startApplication(registry.address)
    const baseURL = await stack.webURL()
    console.log('Waiting for the web proxy at ' + baseURL)
    await waitForHealth(baseURL, signal)
    const custodyBlock = container.history.at(-1).blockNumber
    await finalizeThrough(baseURL, custodyBlock, signal)
    console.log('Finalized registration and handover for ' + container.number)

    await run(process.execPath, [require.resolve('@playwright/test/cli'), 'test', ...process.argv.slice(2)], {
      cwd: web,
      env: {
        ...stack.env,
        TRACEABILITY_E2E_URL: baseURL,
        TRACEABILITY_E2E_CONTAINER: JSON.stringify(container),
      },
      signal,
    })
    if (await registry.blockNumber() !== custodyBlock) {
      throw new Error('The Anvil head moved during the facility reporting scenario')
    }
    console.log('Anvil head is still at the finalized custody acceptance block')
  } catch (error) {
    failure = error
    if (!signal.aborted) {
      await stack.compose(['logs', '--no-color', '--tail', '30', 'api', 'web', 'db'])
        .catch(() => console.error('Could not read logs for ' + stack.project))
    }
    throw error
  } finally {
    try {
      await stack.cleanup()
    } catch (cleanupError) {
      console.error('Could not clean up Compose project ' + stack.project)
      if (!failure) throw cleanupError
    }
  }
}

const controller = new AbortController()
const abort = () => controller.abort()
process.once('SIGINT', abort)
process.once('SIGTERM', abort)

try {
  await verify(controller.signal)
} catch (error) {
  console.error(controller.signal.aborted ? 'Demo verification interrupted' : error.message)
  process.exitCode = controller.signal.aborted ? 130 : 1
} finally {
  process.off('SIGINT', abort)
  process.off('SIGTERM', abort)
}
