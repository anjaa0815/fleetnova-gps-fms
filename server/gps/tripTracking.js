import { DataEngine } from '../models/dataEngine.js';
import { areaOf } from './tripAreas.js';
import { getActiveGeofences } from './geofenceCache.js';
import { autoTripSettings } from '../services/organizationService.js';
import { beginTrip, finishTrip } from '../services/tripLifecycle.js';

// Trips that run themselves: the vehicle leaving the source starts the trip, arriving at the destination completes it.
//
// A "place" is the trip's geofence when one is chosen, else a circle (the organization's radius) around the point
// picked on the map; a trip with neither has no place on that side and is left to people on that side.
//
//   start      the vehicle was seen at the source (sourceSeen), then two consecutive reports outside it
//   complete   two consecutive reports inside the destination, after the trip started
//
// Two reports in a row keep GPS jitter on the edge of a place from starting or completing a trip.

const OPEN_TTL_MS = 15 * 1000;
const CONFIRM_REPORTS = 2;
const EARLY_MS = 6 * 60 * 60 * 1000; // a trip can start up to 6 hours before its planned time ...
const LATE_MS = 24 * 60 * 60 * 1000; // ... and up to a day after its planned end
const MIN_TRIP_MS = 60 * 1000; // arrival is only looked for once the trip has been going for a minute

const openCache = new Map(); // vehicle id -> { at, trips }
const streaks = new Map(); // trip id + side -> consecutive reports in the confirming state

export const invalidateOpenTrips = (vehicle) => openCache.delete(String(vehicle?._id ?? vehicle ?? ''));

async function openTrips(vehicleId) {
  const hit = openCache.get(vehicleId);
  if (hit && Date.now() - hit.at < OPEN_TTL_MS) return hit.trips;
  const trips = (await DataEngine.find('trips', { vehicle: vehicleId, status: { $in: ['Scheduled', 'In Progress'] } }))
    .filter((t) => t.autoTrack !== false)
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
  openCache.set(vehicleId, { at: Date.now(), trips });
  if (openCache.size > 20000) openCache.clear();
  return trips;
}

const streak = (key, on) => {
  const n = on ? (streaks.get(key) || 0) + 1 : 0;
  if (n === 0) streaks.delete(key);
  else streaks.set(key, n);
  return n;
};
const forget = (tripId) => {
  streaks.delete(`${tripId}:out`);
  streaks.delete(`${tripId}:in`);
};

// Looks at the new records of one device and moves its vehicle's trips along. Must run inside the organization's
// tenant context. A failure here must never lose the positions (the caller catches it).
export async function trackTrips({ device, org, records, previousTimestamp }) {
  const settings = autoTripSettings(org);
  if (!settings.enabled) return 0;
  const vehicleId = String(device.vehicle?._id || device.vehicle || '');
  if (!vehicleId) return 0;

  const fresh = records.filter((r) => r.timestamp.getTime() > previousTimestamp).sort((a, b) => a.timestamp - b.timestamp);
  if (fresh.length === 0) return 0;
  const trips = await openTrips(vehicleId);
  if (trips.length === 0) return 0;
  const geofences = await getActiveGeofences(device.orgId);

  let changes = 0;
  for (const record of fresh) {
    const at = record.timestamp.getTime();
    for (const trip of trips) {
      const tripId = String(trip._id);

      if (trip.status === 'In Progress') {
        const area = areaOf(trip, 'destination', geofences, settings.radiusM);
        if (!area) continue;
        const startedAt = new Date(trip.actualStartDate || trip.startDate).getTime();
        if (at < startedAt + MIN_TRIP_MS) continue;
        if (streak(`${tripId}:in`, area.inside(record.lat, record.lng)) < CONFIRM_REPORTS) continue;

        // eslint-disable-next-line no-await-in-loop
        const current = await DataEngine.findById('trips', trip._id);
        forget(tripId);
        if (current?.status === 'In Progress') {
          // eslint-disable-next-line no-await-in-loop
          await finishTrip(current, { actualEndDate: record.timestamp, auto: { place: area.label } });
          changes += 1;
        }
        trip.status = 'Completed';
        invalidateOpenTrips(vehicleId);
        continue;
      }

      if (trip.status !== 'Scheduled') continue;
      const area = areaOf(trip, 'source', geofences, settings.radiusM);
      if (!area) continue;
      if (at < new Date(trip.startDate).getTime() - EARLY_MS || at > new Date(trip.expectedEndDate).getTime() + LATE_MS) continue;

      if (area.inside(record.lat, record.lng)) {
        streak(`${tripId}:out`, false);
        if (!trip.sourceSeen) {
          trip.sourceSeen = true;
          // eslint-disable-next-line no-await-in-loop
          await DataEngine.findByIdAndUpdate('trips', trip._id, { sourceSeen: true });
        }
        continue;
      }
      if (!trip.sourceSeen) continue;
      if (streak(`${tripId}:out`, true) < CONFIRM_REPORTS) continue;
      // another trip of this vehicle is already under way: this one waits for its turn
      if (trips.some((t) => t !== trip && t.status === 'In Progress')) continue;

      // eslint-disable-next-line no-await-in-loop
      const current = await DataEngine.findById('trips', trip._id);
      forget(tripId);
      if (current?.status === 'Scheduled') {
        // eslint-disable-next-line no-await-in-loop
        await beginTrip(current, { at: record.timestamp, auto: { place: area.label } });
        changes += 1;
        trip.status = 'In Progress';
        trip.actualStartDate = record.timestamp;
        invalidateOpenTrips(vehicleId);
      }
    }
  }
  return changes;
}
