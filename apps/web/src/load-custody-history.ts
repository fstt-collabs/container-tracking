import { parseCustodyHistoryResponse, type CustodyHistoryView } from './custody-history-data.ts'

export type CustodyHistoryLoadResult =
  | { status: 'not-found' }
  | { status: 'failure'; message: string }
  | { status: 'ready'; container: CustodyHistoryView }

export type CustodyHistoryFetch = (
  input: string,
  init: { signal: AbortSignal },
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export async function loadCustodyHistory(
  equipmentId: string,
  signal: AbortSignal,
  fetcher: CustodyHistoryFetch = fetch,
): Promise<CustodyHistoryLoadResult> {
  try {
    const response = await fetcher(`/api/containers/${encodeURIComponent(equipmentId)}`, { signal })
    if (response.status === 404) return { status: 'not-found' }
    if (!response.ok) return { status: 'failure', message: `Request failed (${response.status})` }

    const responseBody: unknown = await response.json()
    const container = parseCustodyHistoryResponse(responseBody, equipmentId)
    if (!container) return { status: 'failure', message: 'The server returned an invalid custody history' }
    return { status: 'ready', container }
  } catch (error) {
    return { status: 'failure', message: error instanceof Error ? error.message : 'Request failed' }
  }
}
