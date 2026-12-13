import crypto from 'crypto';
import { DataEngine } from '../models/dataEngine.js';
import { runAsSystem, runWithTenant } from '../middleware/tenantContext.js';
import { deliverySettings } from '../services/organizationService.js';
import { deliveryUsage, planCap } from '../notify/dispatcher.js';
import { normalizePhone } from '../notify/phone.js';
import { translate } from '../utils/serverI18n.js';
import { isOnline } from './deviceController.js';
import { haversineKm } from './trackingController.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const AFTER_DELIVERY_MS = 48 * 60 * 60 * 1000; // a finished trip's link keeps working for two days
const TRAIL_POINTS = 500; // newest reports read per request
const TRAIL_SHOWN = 150;
const ROAD_FACTOR = 1.3; // a road is longer than the straight line
// one answer per token is reused for a few seconds, so a page polling every 15 s (or a flood) costs the database little
const cacheMs = () => (process.env.TRACKING_CACHE_MS !== undefined ? Number(process.env.TRACKING_CACHE_MS) : 10 * 1000);

const baseUrlFor = (req) => process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
const newToken = () => crypto.randomBytes(32).toString('base64url');
const oneLine = (text) => String(text).replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f]/g, '').trim();

const linkData = (trip, req) => ({
  enabled: Boolean(trip.trackingToken),
  url: trip.trackingToken ? `${baseUrlFor(req)}/track/${trip.trackingToken}` : '',
  consigneeName: trip.consigneeName || '',
  consigneePhone: trip.consigneePhone || '',
  consigneeEmail: trip.consigneeEmail || ''
});

async function ownTrip(req, res) {
  const trip = await DataEngine.findById('trips', req.params.id);
  if (!trip) res.status(404).json({ success: false, message: 'Trip not found' });
  return trip;
}

// @desc Create (or renew) the link for the consignee and save the consignee's contact details
// @route POST /api/trips/:id/tracking   { consigneeName?, consigneePhone?, consigneeEmail?, renew? }
export const createTrackingLink = async (req, res, next) => {
  try {
    const trip = await ownTrip(req, res);
    if (!trip) return undefined;
    const update = {};
    const { consigneeName, consigneePhone, consigneeEmail } = req.body;
    if (consigneeName !== undefined) {
      if (typeof consigneeName !== 'string' || consigneeName.trim().length > 80) {
        return res.status(400).json({ success: false, message: 'Consignee name must be at most 80 characters' });
      }
      update.consigneeName = oneLine(consigneeName);
    }
    if (consigneePhone !== undefined) {
      const raw = typeof consigneePhone === 'string' ? consigneePhone.trim() : '';
      if (raw && !normalizePhone(raw)) return res.status(400).json({ success: false, message: 'Consignee phone number is not valid' });
      update.consigneePhone = raw;
    }
    if (consigneeEmail !== undefined) {
      const raw = typeof consigneeEmail === 'string' ? consigneeEmail.trim().toLowerCase() : '';
      if (raw && (raw.length > 200 || !EMAIL_RE.test(raw))) return res.status(400).json({ success: false, message: 'Consignee email address is not valid' });
      update.consigneeEmail = raw;
    }
    if (!trip.trackingToken || req.body.renew === true) update.trackingToken = newToken();
    const saved = await DataEngine.findByIdAndUpdate('trips', trip._id, update);
    return res.status(200).json({ success: true, data: linkData(saved, req) });
  } catch (error) {
    return next(error);
  }
};

// @desc Switch the link off: the address stops working at once
// @route DELETE /api/trips/:id/tracking
export const revokeTrackingLink = async (req, res, next) => {
  try {
    const trip = await ownTrip(req, res);
    if (!trip) return undefined;
    // null (not an empty string): the unique index only looks at string tokens
    const saved = await DataEngine.findByIdAndUpdate('trips', trip._id, { trackingToken: null });
    return res.status(200).json({ success: true, data: linkData(saved || { ...trip, trackingToken: null }, req) });
  } catch (error) {
    return next(error);
  }
};

// @desc Send the link to the consignee by email and / or SMS (queued like the alerts: the worker sends and retries)
// @route POST /api/trips/:id/tracking/send   { channels: ['email', 'sms'] }
export const sendTrackingLink = async (req, res, next) => {
  try {
    const trip = await ownTrip(req, res);
    if (!trip) return undefined;
    if (!trip.trackingToken) return res.status(400).json({ success: false, message: 'Create the tracking link first' });
    const channels = [...new Set(Array.isArray(req.body.channels) ? req.body.channels : [])].filter((c) => c === 'email' || c === 'sms');
    if (channels.length === 0) return res.status(400).json({ success: false, message: 'Choose email, SMS or both' });

    const vehicle = await DataEngine.findById('vehicles', trip.vehicle?._id || trip.vehicle);
    const lang = deliverySettings(req.org).language;
    const params = {
      company: req.org.name,
      vehicle: vehicle?.registrationNumber || '',
      source: trip.source,
      destination: trip.destination,
      url: linkData(trip, req).url
    };
    const t = (text) => translate(lang, text, params);
    const usage = await deliveryUsage();
    const results = [];
    for (const channel of channels) {
      const to = channel === 'email' ? trip.consigneeEmail : normalizePhone(trip.consigneePhone);
      const base = {
        type: 'tracking_link',
        channel,
        to: to || '-',
        subject: channel === 'email' ? oneLine(t('{company}: follow your delivery')) : '',
        text: channel === 'email' ? t('Hello,\n\nYour cargo ({vehicle}, {source} - {destination}) is on its way. See where the vehicle is right now:\n{url}\n\n{company}') : oneLine(t('{company}: follow your delivery ({vehicle}) here: {url}')),
        attempts: 0,
        simulated: false
      };
      const cap = planCap(req.org, channel);
      let doc;
      if (!to) doc = { ...base, status: 'skipped', lastError: channel === 'email' ? 'No email address' : 'No valid phone number' };
      else if (cap >= 0 && usage[channel] >= cap) doc = { ...base, status: 'skipped', lastError: 'Daily limit of your plan reached' };
      else {
        usage[channel] += 1;
        doc = { ...base, status: 'queued', nextAttemptAt: new Date().toISOString() };
      }
      // eslint-disable-next-line no-await-in-loop
      const created = await DataEngine.create('deliveries', doc);
      results.push({ channel, status: created.status, error: created.lastError || '' });
    }
    return res.status(200).json({ success: true, data: results });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------------------------------------
// Public page data: no sign-in, the token is the only key. It shows the least that is useful:
// vehicle plate, route, status, ETA and where the vehicle is while the trip is running.
// Never: driver, costs, notes, other trips, other vehicles.
const cache = new Map();

async function buildView(trip) {
  const org = await DataEngine.findById('organizations', trip.orgId);
  if (!org || org.status === 'suspended') return null;
  const vehicleId = trip.vehicle?._id || trip.vehicle;
  const vehicle = await DataEngine.findById('vehicles', vehicleId);

  const view = {
    company: { name: org.name, logoUrl: org.branding?.logoUrl || '', primaryColor: org.branding?.primaryColor || '#2563eb' },
    status: trip.status,
    tripId: trip.tripId,
    vehicle: { plate: vehicle?.registrationNumber || '', type: vehicle?.vehicleType || '' },
    source: trip.source,
    destination: trip.destination,
    sourcePoint: trip.sourcePoint || null,
    destinationPoint: trip.destinationPoint || null,
    cargoType: trip.cargoType || '',
    startDate: trip.startDate,
    expectedEndDate: trip.expectedEndDate,
    startedAt: trip.actualStartDate || null,
    deliveredAt: trip.status === 'Completed' ? trip.actualEndDate || null : null,
    position: null,
    trail: [],
    remainingKm: null,
    etaMinutes: null,
    updatedAt: new Date().toISOString()
  };

  // the vehicle's position is shared only while the trip is running
  if (trip.status === 'In Progress') {
    const device = await DataEngine.findOne('devices', { vehicle: String(vehicleId) });
    const last = device?.lastPosition;
    if (last && Number.isFinite(last.lat)) {
      view.position = { lat: last.lat, lng: last.lng, heading: last.heading ?? 0, speed: Math.round(last.speed || 0), timestamp: last.timestamp, online: isOnline(device) };
      // from shortly before the start: automatic starts are noticed a little after the vehicle left
      const since = new Date(trip.actualStartDate ? new Date(trip.actualStartDate).getTime() - 10 * 60 * 1000 : Date.now() - 12 * 3600 * 1000);
      const rows = (await DataEngine.find('positions', { device: device._id, timestamp: { $gte: since } }, { sort: { timestamp: -1 }, limit: TRAIL_POINTS })).reverse();
      const stride = Math.max(1, Math.ceil(rows.length / TRAIL_SHOWN));
      view.trail = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1).map((p) => [p.lat, p.lng]);

      if (trip.destinationPoint && Number.isFinite(trip.destinationPoint.lat)) {
        const km = haversineKm(last, trip.destinationPoint) * ROAD_FACTOR;
        view.remainingKm = Math.round(km * 10) / 10;
        // pace: the average speed of the recent moving reports, never below 25 km/h (traffic, stops)
        const moving = rows.slice(-60).map((p) => p.speed || 0).filter((v) => v > 5);
        const pace = moving.length >= 3 ? Math.max(25, moving.reduce((a, b) => a + b, 0) / moving.length) : 40;
        view.etaMinutes = Math.round((km / pace) * 60);
      }
    }
  }
  return view;
}

// @desc What the consignee sees
// @route GET /api/public/track/:token
export const getPublicTracking = async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const { token } = req.params;
    if (!TOKEN_RE.test(token)) return res.status(404).json({ success: false, message: 'This tracking link is not valid' });

    const hit = cache.get(token);
    if (hit && Date.now() - hit.at < cacheMs()) return res.status(hit.status).json(hit.body);

    const trip = await runAsSystem(() => DataEngine.findOne('trips', { trackingToken: token }));
    let status = 404;
    let body = { success: false, message: 'This tracking link is not valid' };
    const expired = trip && trip.status === 'Completed' && trip.actualEndDate && Date.now() - new Date(trip.actualEndDate).getTime() > AFTER_DELIVERY_MS;
    if (trip && trip.status !== 'Cancelled' && !expired) {
      const view = await runWithTenant({ orgId: String(trip.orgId) }, () => buildView(trip));
      if (view) {
        status = 200;
        body = { success: true, data: view };
      }
    }
    if (cache.size > 2000) cache.clear();
    cache.set(token, { at: Date.now(), status, body });
    return res.status(status).json(body);
  } catch (error) {
    return next(error);
  }
};
