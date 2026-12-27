import { setTimeout as delay } from 'node:timers/promises'

async function requestJSON(baseURL, path, signal, payload) {
  const response = await fetch(new URL(path, baseURL), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    redirect: 'error',
    ...(payload && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  })
  if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status)
  return response.json()
}

export async function finalizeThrough(baseURL, target, signal, { fresh = true } = {}) {
  const initial = await requestJSON(baseURL, '/api/finality', signal)
  let height = initial.finalized.height
  if (fresh && height !== 0) throw new Error('Expected genesis finality in the fresh verification stack')

  while (height < target) {
    const next = await requestJSON(baseURL, '/api/finality/round', signal, { proposer: 'north-port' })
    if (next.outcome !== 'finalized' || next.finalized.height !== height + 1) {
      throw new Error('Could not finalize block ' + (height + 1) + ' of ' + target)
    }
    height = next.finalized.height
  }
}

export async function waitForHealth(baseURL, signal) {
  const startup = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
  let lastFailure
  while (!startup.aborted) {
    try {
      const health = await requestJSON(baseURL, '/api/health', startup)
      if (health.status === 'ok' && health.chainId === 31337 && health.database === 'ok') return
      lastFailure = new Error('Unexpected health response')
    } catch (error) {
      lastFailure = error
    }
    if (!startup.aborted) await delay(1000, undefined, { signal })
  }
  signal.throwIfAborted()
  throw new Error('The web server could not reach the API, PostgreSQL and Anvil within 5 minutes. ' + lastFailure?.message)
}
