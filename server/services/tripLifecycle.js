import { DataEngine } from '../models/dataEngine.js';

// Starting and completing a trip: shared by the buttons (tripController) and by the GPS tracking that does it
// when the vehicle leaves the source / arrives at the destination (server/gps/tripTracking.js).
// Must run inside the organization's tenant context.

const idOf = (v) => v?._id || v;

// Vehicle and driver go "On Trip". `auto`: { place, at } when the GPS did it.
export async function beginTrip(trip, { auto = null, at = new Date() } = {}) {
  const started = await DataEngine.findByIdAndUpdate('trips', trip._id, {
    status: 'In Progress',
    actualStartDate: at,
    ...(auto ? { autoStarted: true } : {})
  });

  if (idOf(trip.vehicle)) await DataEngine.findByIdAndUpdate('vehicles', idOf(trip.vehicle), { status: 'On Trip' });
  if (idOf(trip.driver)) await DataEngine.findByIdAndUpdate('drivers', idOf(trip.driver), { status: 'On Trip' });

  await DataEngine.create(
    'notifications',
    auto
      ? {
          type: 'trip_started',
          title: 'Trip started automatically',
          message: `Trip ${trip.tripId} left ${auto.place} and is on its way to ${trip.destination}`,
          titleKey: 'Trip started automatically',
          messageKey: 'Trip {tripId} left {place} and is on its way to {destination}',
          params: { tripId: trip.tripId, place: auto.place, destination: trip.destination },
          relatedEntity: 'Trip',
          relatedEntityId: trip._id
        }
      : {
          type: 'trip_started',
          title: 'Trip Commenced',
          message: `Trip ${trip.tripId} has departed for ${trip.destination}`,
          relatedEntity: 'Trip',
          relatedEntityId: trip._id
        }
  );
  return started;
}

// Vehicle and driver are available again; the trip's distance is added to the vehicle's mileage.
export async function finishTrip(trip, { actualEndDate = new Date(), fuelUsed = 0, tripExpense = 0, auto = null } = {}) {
  const completed = await DataEngine.findByIdAndUpdate('trips', trip._id, {
    status: 'Completed',
    actualEndDate: new Date(actualEndDate),
    fuelUsed: Number(fuelUsed) || trip.fuelUsed || 0,
    tripExpense: Number(tripExpense) || trip.tripExpense || 0,
    ...(auto ? { autoCompleted: true } : {})
  });

  if (idOf(trip.vehicle)) {
    const v = await DataEngine.findById('vehicles', idOf(trip.vehicle));
    await DataEngine.findByIdAndUpdate('vehicles', idOf(trip.vehicle), {
      status: 'Available',
      currentMileage: (v?.currentMileage || 0) + (trip.distance || 0)
    });
  }
  if (idOf(trip.driver)) await DataEngine.findByIdAndUpdate('drivers', idOf(trip.driver), { status: 'Available' });

  await DataEngine.create(
    'notifications',
    auto
      ? {
          type: 'trip_completed',
          title: 'Trip completed automatically',
          message: `Trip ${trip.tripId} arrived at ${auto.place} (${trip.distance} km).`,
          titleKey: 'Trip completed automatically',
          messageKey: 'Trip {tripId} arrived at {place} ({km} km).',
          params: { tripId: trip.tripId, place: auto.place, km: trip.distance },
          relatedEntity: 'Trip',
          relatedEntityId: trip._id
        }
      : {
          type: 'trip_completed',
          title: 'Trip Completed',
          message: `Trip ${trip.tripId} arrived successfully at ${trip.destination} (${trip.distance} km).`,
          relatedEntity: 'Trip',
          relatedEntityId: trip._id
        }
  );
  return completed;
}
