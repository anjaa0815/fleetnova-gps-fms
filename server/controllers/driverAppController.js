import { DataEngine } from '../models/dataEngine.js';
import { sameId, idOf } from '../utils/ids.js';
import { driverProfileOf } from '../utils/driverProfile.js';
import { isOnline } from './deviceController.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const tripView = (t) => ({
  _id: t._id,
  tripId: t.tripId,
  status: t.status,
  source: t.source,
  destination: t.destination,
  sourcePoint: t.sourcePoint || null,
  destinationPoint: t.destinationPoint || null,
  distance: t.distance,
  cargoType: t.cargoType || '',
  startDate: t.startDate,
  expectedEndDate: t.expectedEndDate,
  actualStartDate: t.actualStartDate || null,
  actualEndDate: t.actualEndDate || null,
  vehicle: t.vehicle ? { _id: idOf(t.vehicle), registrationNumber: t.vehicle.registrationNumber || '', type: t.vehicle.type || '' } : null
});

// @desc Everything the driver's phone screen needs in one call: profile, current trip, next trips, vehicle position
// @route GET /api/driver-app/home   (role: driver)
export const getDriverHome = async (req, res, next) => {
  try {
    const profile = await driverProfileOf(req.user);
    if (!profile) {
      return res.status(200).json({
        success: true,
        data: { linked: false, user: { name: req.user.name }, activeTrip: null, upcomingTrips: [], recentTrips: [], vehicle: null, position: null }
      });
    }

    const all = await DataEngine.find('trips', {}, { populate: ['vehicle'] });
    const mine = all.filter((t) => sameId(t.driver, profile._id));
    const byStart = (a, b) => new Date(a.startDate) - new Date(b.startDate);

    const activeTrip = mine.filter((t) => t.status === 'In Progress').sort(byStart)[0] || null;
    const upcomingTrips = mine.filter((t) => t.status === 'Scheduled').sort(byStart).slice(0, 5);
    const recentTrips = mine
      .filter((t) => t.status === 'Completed')
      .sort((a, b) => new Date(b.actualEndDate || b.updatedAt || 0) - new Date(a.actualEndDate || a.updatedAt || 0))
      .slice(0, 5);

    // the vehicle the driver is driving now, else the next trip's, else the assigned one
    const vehicleRef = activeTrip?.vehicle || upcomingTrips[0]?.vehicle || profile.assignedVehicle || null;
    const vehicleId = idOf(vehicleRef);
    const vehicle = vehicleId ? await DataEngine.findById('vehicles', vehicleId) : null;

    let position = null;
    if (vehicle) {
      const devices = await DataEngine.find('devices');
      const device = devices.find((d) => sameId(d.vehicle, vehicle._id));
      const last = device?.lastPosition;
      if (last && Number.isFinite(last.lat)) {
        position = { lat: last.lat, lng: last.lng, speed: Math.round(last.speed || 0), timestamp: last.timestamp, online: isOnline(device) };
      }
    }

    let licenseDaysLeft = null;
    if (profile.licenseExpiry) licenseDaysLeft = Math.ceil((new Date(profile.licenseExpiry).getTime() - Date.now()) / DAY_MS);

    res.status(200).json({
      success: true,
      data: {
        linked: true,
        user: { name: req.user.name },
        driver: { _id: profile._id, name: profile.name, driverId: profile.driverId, phone: profile.phone, status: profile.status, licenseDaysLeft },
        vehicle: vehicle ? { _id: vehicle._id, registrationNumber: vehicle.registrationNumber, type: vehicle.type, status: vehicle.status } : null,
        activeTrip: activeTrip ? tripView(activeTrip) : null,
        upcomingTrips: upcomingTrips.map(tripView),
        recentTrips: recentTrips.map(tripView),
        position,
        dispatcherPhone: req.org?.contactPhone || ''
      }
    });
  } catch (error) {
    next(error);
  }
};
