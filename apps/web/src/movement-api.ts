import { containerNumber, record, validEquipment } from './movement-data.ts'
import { parseTrips } from './checkpoints.ts'

export type Access = { token: string; expire: () => void; organization?: boolean }
export class PilotError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const conflicts: Record<string, string> = {
  duplicate_gate: 'Already reported. Reload the trip and inspect the existing report.',
  stale_report: 'Someone corrected this report. Reload and review the new version.',
  ambiguous: 'Several registrations match. Confirm the equipment ID with dispatch.',
  shared_leg_conflict: 'This shared leg conflicts with a record already on this server.',
}

export async function pilotRequest(access: Access, path: string, signal: AbortSignal,
  body?: object, fetcher = fetch): Promise<unknown> {
  if (!/^\/(facilities|containers\/search\?number=[^#&]+|containers\/0x[\da-f]{64}\/(movements|operations|authority-actions|shared-gates(?:\/[1-9]\d*\/gate_(?:in|out))?)|movements(?:\/[1-9]\d*\/reports)?|reports\/[1-9]\d*\/corrections)$/i.test(path)) {
    throw new Error('Invalid movement request.')
  }
  let response: Response
  try {
    response = await fetcher('/api' + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + access.token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
  } catch {
    throw new PilotError('network', body ? 'Save status unknown. Reload before trying again.' : 'Cannot reach the service. Try again.')
  }
  if (response.status === 401) {
    if (!signal.aborted) access.expire()
    throw new PilotError('unauthorized', access.organization ? 'Sign in again to access reports.' : 'Check your demo token.')
  }
  const data: unknown = await response.json().catch(() => null)
  if (response.status === (body ? 201 : 200)) return data
  const code = record(data) && typeof data.code === 'string' ? data.code : ''
  if (response.status === 409 && code === 'authority_conflict' && record(data) && typeof data.message === 'string') {
    throw new PilotError(code, data.message)
  }
  if (response.status === 409 && code === 'retired') throw new PilotError(code, 'Retired containers cannot start a new trip.')
  if (body && response.status === 409 && !Object.hasOwn(conflicts, code)) {
    throw new PilotError('conflict', 'Conflict. Reload and review the trip before trying again.')
  }
  if (body && ![400, 403, 404, 409, 413].includes(response.status)) {
    throw new PilotError('uncertain', 'Save status unknown. Reload before trying again.')
  }
  const errors: Record<number, string> = {
    400: 'Check the required fields, references and time.',
    403: path.includes('/shared-gates') ? 'The signer, facility or account is not authorized for this report.'
      : 'This credential cannot perform that action. Check your role and facility.',
    404: code !== 'missing' ? 'Check whether the movement demo is enabled.'
      : path.startsWith('/containers/search?') ? 'No registered container matches that number.' : 'This record is no longer available.',
    409: Object.hasOwn(conflicts, code) ? conflicts[code] : 'Conflict. Reload before continuing.',
    413: 'The request exceeds 16 KiB. Shorten the references or reason.',
    503: 'The movement service is unavailable. Try again later.',
  }
  throw new PilotError(code, errors[response.status] ?? 'Unexpected response from the movement service.')
}

export async function search(access: Access, input: string, signal: AbortSignal, fetcher = fetch) {
  const number = input.trim()
  if (!number) throw new Error('Enter a container number.')
  const result = await pilotRequest(access, '/containers/search?' + new URLSearchParams({ number }), signal, undefined, fetcher)
  if (!record(result) || !validEquipment(result.equipmentId) || typeof result.containerNumber !== 'string'
      || result.containerNumber.toUpperCase() !== number.toUpperCase()
      || containerNumber(result.equipmentId)?.toUpperCase() !== number.toUpperCase()) {
    throw new Error('The registration does not match this number.')
  }
  return result.equipmentId.toLowerCase()
}

export async function loadTrips(access: Access, id: string, signal: AbortSignal, fetcher = fetch) {
  return parseTrips(await pilotRequest(access, '/containers/' + id + '/movements', signal, undefined, fetcher), id)
}
