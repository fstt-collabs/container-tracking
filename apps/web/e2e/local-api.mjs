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

export async function checkHealth(baseURL, signal) {
  const health = await requestJSON(baseURL, '/api/health', signal)
  if (health.status !== 'ok' || health.chainId !== 31337 || health.database !== 'ok') {
    throw new Error('Expected Vite to reach Go, PostgreSQL and the disposable Anvil chain')
  }
}
