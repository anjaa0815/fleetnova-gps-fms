import { haversineMeters, isInsideGeofence } from './geometry.js';

// The places of a trip: its geofence when one is chosen, else a circle (the organization's radius) around the point
// picked on the map. geofences: the organization's active geofences (see geofenceCache.js).

// { inside(lat, lng), label } for one side of a trip, or null
export function areaOf(trip, side, geofences, radiusM) {
  const fenceId = trip[`${side}Geofence`];
  const fence = fenceId ? geofences.find((g) => g._id === String(fenceId?._id ?? fenceId)) : null;
  if (fence) return { inside: (lat, lng) => isInsideGeofence(fence, lat, lng), label: fence.name };
  const point = trip[`${side}Point`];
  if (point && Number.isFinite(point.lat) && Number.isFinite(point.lng)) {
    return { inside: (lat, lng) => haversineMeters(lat, lng, point.lat, point.lng) <= radiusM, label: trip[side] };
  }
  return null;
}
