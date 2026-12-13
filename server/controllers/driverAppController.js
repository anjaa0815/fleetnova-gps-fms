import { DataEngine } from '../models/dataEngine.js';
import { sameId, idOf } from '../utils/ids.js';
import { driverProfileOf } from '../utils/driverProfile.js';
import { isOnline } from './deviceController.js';
import { weighingSummary } from '../utils/weighing.js';
import { ingestRecords } from '../gps/ingestion.js';
import { enqueueDeliveries } from '../notify/dispatcher.js';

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
  weighings: t.weighings || null,
  weighingSummary: weighingSummary(t.weighings),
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

    // the phone can stand in for a tracker only when the vehicle's device is an HTTP (phone) one
    const vehicleDevice = vehicle ? (await DataEngine.find('devices')).find((d) => sameId(d.vehicle, vehicle._id)) : null;

    res.status(200).json({
      success: true,
      data: {
        linked: true,
        phoneTracking: vehicleDevice?.protocol === 'osmand',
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

// ---------------------------------------------------------------------------------------------
// Phone as the vehicle's tracker
// ---------------------------------------------------------------------------------------------
const MAX_POINTS = 30;
const MAX_ACCURACY_M = 200;
const lastCall = new Map();

// @desc Positions from the driver's phone, stored as the position of the vehicle of the running trip
// @route POST /api/driver-app/location   body: { points: [{ lat, lng, speed (m/s), heading, altitude, accuracy (m), timestamp (ms) }] }
export const postLocation = async (req, res, next) => {
  try {
    const points = Array.isArray(req.body?.points) ? req.body.points.slice(0, MAX_POINTS) : [];
    if (points.length === 0) return res.status(400).json({ success: false, message: 'No positions sent' });

    const userKey = String(req.user._id);
    if (Date.now() - (lastCall.get(userKey) || 0) < 2000) {
      return res.status(429).json({ success: false, message: 'Too many requests' });
    }
    lastCall.set(userKey, Date.now());
    if (lastCall.size > 5000) lastCall.clear();

    const profile = await driverProfileOf(req.user);
    const trips = profile ? await DataEngine.find('trips', { status: 'In Progress' }) : [];
    const trip = trips.find((t) => sameId(t.driver, profile._id));
    // tracking only happens while the driver's trip is running
    if (!trip) return res.status(200).json({ success: true, accepted: 0, reason: 'no_active_trip' });

    const devices = await DataEngine.find('devices');
    const device = devices.find((d) => sameId(d.vehicle, trip.vehicle));
    if (!device) return res.status(200).json({ success: true, accepted: 0, reason: 'no_phone_device' });
    // a real tracker stays the source of truth: the phone is never mixed into its track
    if (device.protocol !== 'osmand') return res.status(200).json({ success: true, accepted: 0, reason: 'vehicle_has_tracker' });

    const num = (v) => (v === null || v === undefined || v === '' ? undefined : Number(v));
    const records = [];
    for (const p of points) {
      const accuracy = num(p?.accuracy);
      if (accuracy !== undefined && accuracy > MAX_ACCURACY_M) continue; // a rough fix would draw the vehicle in the wrong street
      const speedMs = num(p?.speed);
      records.push({
        timestamp: new Date(Number(p?.timestamp) || Date.now()),
        lat: num(p?.lat),
        lng: num(p?.lng),
        speed: Number.isFinite(speedMs) && speedMs > 0 ? speedMs * 3.6 : 0,
        heading: Number.isFinite(num(p?.heading)) ? num(p.heading) : 0,
        altitude: Number.isFinite(num(p?.altitude)) ? num(p.altitude) : 0,
        satellites: 0,
        io: {}
      });
    }
    if (records.length === 0) return res.status(200).json({ success: true, accepted: 0, reason: 'low_accuracy' });

    await ingestRecords(device, records);
    return res.status(200).json({ success: true, accepted: records.length });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------------------------------------
// SOS
// ---------------------------------------------------------------------------------------------
const SOS_KINDS = {
  accident: 'SOS from {driver} ({vehicle}): road accident. {note}',
  breakdown: 'SOS from {driver} ({vehicle}): vehicle breakdown. {note}',
  medical: 'SOS from {driver} ({vehicle}): medical emergency. {note}',
  danger: 'SOS from {driver} ({vehicle}): in danger (attack, theft). {note}',
  other: 'SOS from {driver} ({vehicle}): needs help. {note}'
};
const SOS_REPEAT_MS = 2 * 60 * 1000;
const cleanNote = (v) => String(v || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200);
const validCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

// @desc The driver presses SOS: every administrator and fleet manager is told at once (app, e-mail, SMS) with the position
// @route POST /api/driver-app/sos   body: { kind, note, lat, lng }
export const sendSos = async (req, res, next) => {
  try {
    const kind = Object.keys(SOS_KINDS).includes(req.body?.kind) ? req.body.kind : 'other';
    const note = cleanNote(req.body?.note);
    const profile = await driverProfileOf(req.user);
    const driverName = profile?.name || req.user.name || 'Driver';

    // pressed twice by accident or nervousness: the managers already know
    const earlier = (await DataEngine.find('notifications', { type: 'sos' }))
      .filter((n) => n.params?.driverUserId === userIdOf(req) && !n.params?.cancelled && !n.params?.cancel &&
        Date.now() - new Date(n.createdAt).getTime() < SOS_REPEAT_MS)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
    if (earlier) return res.status(200).json({ success: true, duplicate: true, data: { _id: earlier._id } });

    // the vehicle: the running trip's, else the assigned one
    let vehicle = null;
    if (profile) {
      const trips = await DataEngine.find('trips', { status: 'In Progress' }, { populate: ['vehicle'] });
      const trip = trips.find((t) => sameId(t.driver, profile._id));
      const ref = trip?.vehicle || profile.assignedVehicle;
      vehicle = idOf(ref) ? await DataEngine.findById('vehicles', idOf(ref)) : null;
    }

    // where: the phone's own fix, else the vehicle tracker's last known position
    let lat = Number(req.body?.lat);
    let lng = Number(req.body?.lng);
    if (!validCoord(lat, lng)) {
      lat = undefined; lng = undefined;
      if (vehicle) {
        const device = (await DataEngine.find('devices')).find((d) => sameId(d.vehicle, vehicle._id));
        const last = device?.lastPosition;
        if (last && validCoord(last.lat, last.lng)) { lat = last.lat; lng = last.lng; }
      }
    }

    const params = {
      driver: driverName,
      vehicle: vehicle?.registrationNumber || '-',
      note: note ? `"${note}"` : '',
      kind,
      lat,
      lng,
      driverUserId: userIdOf(req),
      driverId: profile ? String(profile._id) : null,
      phone: profile?.phone || req.user.phone || ''
    };
    const messageKey = SOS_KINDS[kind];
    const fill = (text) => text.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '').trim();

    const notification = await DataEngine.create('notifications', {
      type: 'sos',
      title: 'SOS: a driver needs help',
      message: fill(messageKey),
      titleKey: 'SOS: a driver needs help',
      messageKey,
      params,
      relatedEntity: vehicle ? 'Vehicle' : null,
      relatedEntityId: vehicle ? String(vehicle._id) : null
    });

    try {
      await enqueueDeliveries({ org: req.org, notification });
    } catch (error) {
      console.error(`[SOS] Could not queue deliveries: ${error.message}`);
    }

    return res.status(201).json({ success: true, data: { _id: notification._id, located: lat !== undefined } });
  } catch (error) {
    return next(error);
  }
};

const userIdOf = (req) => String(req.user._id);

// @desc The driver pressed SOS by mistake: the managers are told it is a false alarm
// @route POST /api/driver-app/sos/cancel   body: { id }
export const cancelSos = async (req, res, next) => {
  try {
    const original = await DataEngine.findById('notifications', String(req.body?.id || ''));
    if (!original || original.type !== 'sos' || original.params?.driverUserId !== userIdOf(req) || original.params?.cancel) {
      return res.status(404).json({ success: false, message: 'SOS not found' });
    }
    if (original.params?.cancelled) return res.status(200).json({ success: true, duplicate: true });

    await DataEngine.findByIdAndUpdate('notifications', original._id, { isRead: true, params: { ...original.params, cancelled: true } });

    const params = { ...original.params, cancel: true, note: '' };
    const messageKey = 'False alarm: {driver} ({vehicle}) cancelled the SOS.';
    const notification = await DataEngine.create('notifications', {
      type: 'sos',
      title: 'SOS cancelled',
      message: messageKey.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? ''),
      titleKey: 'SOS cancelled',
      messageKey,
      params,
      relatedEntity: original.relatedEntity,
      relatedEntityId: original.relatedEntityId
    });
    try {
      await enqueueDeliveries({ org: req.org, notification });
    } catch (error) {
      console.error(`[SOS] Could not queue deliveries: ${error.message}`);
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
