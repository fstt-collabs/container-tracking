import { validEquipment, validId } from './movement-data.ts'
import type { Trip } from './checkpoints.ts'

// A bare equipment link opens the newest plan. A broken or obsolete link
// must never silently select a different target for a reporter.
export function resolveTrip(trips: Trip[], params: URLSearchParams) {
  const values = params.getAll('trip')
  if (!values.length) return { trip: trips[0], error: '' }
  if (values.length !== 1 || !validId(values[0])) {
    return { trip: undefined, error: 'Invalid trip link. Choose a trip to continue.' }
  }
  const trip = trips.find(({ plan }) => plan.id === values[0])
  return { trip, error: trip ? '' : 'The linked trip is unavailable for this container.' }
}

export function tripPath(equipment: string, tripId: string) {
  if (!validEquipment(equipment) || !validId(tripId)) throw new Error('Invalid trip link.')
  return '/containers/' + equipment.toLowerCase() + '?trip=' + tripId
}
