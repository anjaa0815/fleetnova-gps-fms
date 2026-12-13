import { DataEngine } from '../models/dataEngine.js';
import { createAnalyzer, dayKey } from '../reports/gpsAnalysis.js';
import { createBehaviorTracker, gradeOf, idlePercent, scoreDriving } from '../reports/driving.js';
import { translate } from '../utils/serverI18n.js';
import { createFuelTracker, fuelSensorOf } from '../reports/fuelLevel.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_MS = 31 * DAY_MS;
const ALERT_TYPES = ['speeding', 'geofence_enter', 'geofence_exit'];

// Fuel burnt by an idling engine, litres per hour; an organization can set its own figure (a truck idles at 2-4 l/h)
export const DEFAULT_IDLE_FUEL_LPH = 2;

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const idOf = (v) => String(v?._id ?? v ?? '');

function parseRange(query) {
  const to = query.to ? new Date(query.to) : new Date();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 7 * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) return { error: 'Invalid time range' };
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) return { error: 'Time range cannot exceed 31 days' };
  return { from, to };
}

// Builds the report data for one organization (must run inside the tenant context).
// org supplies the speed limit and the idle fuel rate; without it speeding is not measured.
export async function buildGpsReport({ from, to, vehicleId, org }) {
  const vehicles = vehicleId ? [await DataEngine.findById('vehicles', vehicleId)].filter(Boolean) : await DataEngine.find('vehicles');
  const speedLimit = org?.settings?.speedLimitKmh || 0;
  const idleLph = Number(org?.settings?.idleFuelLph) > 0 ? Number(org.settings.idleFuelLph) : DEFAULT_IDLE_FUEL_LPH;
  const driverNames = new Map((await DataEngine.find('drivers')).map((d) => [idOf(d), d.name]));

  // Positions are streamed one vehicle at a time (index: organization + vehicle + time) into the incremental
  // analyzer, so memory use depends on the number of trips and stops, not on the number of points.
  // Every point also feeds the analyzer of whoever was driving: the driver of the trip that covers that moment,
  // else the vehicle's assigned driver. That gives each driver their own numbers and score.
  const fuelLevelByVehicle = new Map();
  const analysisByVehicle = new Map();
  const behaviorByVehicle = new Map();
  const perDriver = new Map(); // driver id ('' = nobody known) -> { analyses: [...], behaviors: [...], vehicles: Set }
  for (const vehicle of vehicles) {
    const id = String(vehicle._id);
    const analyzer = createAnalyzer();
    const tracker = createBehaviorTracker({ speedLimit });

    // eslint-disable-next-line no-await-in-loop
    const intervals = (await DataEngine.find('trips', { vehicle: id }))
      .filter((t) => t.status !== 'Cancelled' && t.driver)
      .map((t) => ({ from: Date.parse(t.startDate), to: Date.parse(t.actualEndDate || t.expectedEndDate), driver: idOf(t.driver) }))
      .filter((i) => i.from <= to.getTime() && i.to >= from.getTime());
    const assigned = vehicle.assignedDriver ? idOf(vehicle.assignedDriver) : '';
    const perVehicleDrivers = new Map();
    const driverFor = (ts) => intervals.find((i) => ts >= i.from && ts <= i.to)?.driver || assigned;

    // a tank sensor on the vehicle's tracker (kind "fuel") adds the fuel level analysis
    // eslint-disable-next-line no-await-in-loop
    const device = await DataEngine.findOne('devices', { vehicle: id });
    const fuelSensor = fuelSensorOf(device?.sensors);
    const fuelTracker = fuelSensor ? createFuelTracker({ sensor: fuelSensor }) : null;

    const stream = DataEngine.stream(
      'positions',
      { vehicle: id, timestamp: { $gte: from, $lte: to } },
      { sort: { timestamp: 1 }, select: ['lat', 'lng', 'speed', 'ignition', 'timestamp', ...(fuelTracker ? ['attributes'] : [])] }
    );
    // eslint-disable-next-line no-await-in-loop
    for await (const raw of stream) {
      const p = { lat: raw.lat, lng: raw.lng, speed: raw.speed || 0, ignition: raw.ignition, timestamp: new Date(raw.timestamp).getTime() };
      analyzer.push(p);
      tracker.push(p);
      fuelTracker?.push({ ...p, attributes: raw.attributes });

      const who = driverFor(p.timestamp);
      let entry = perVehicleDrivers.get(who);
      if (!entry) {
        entry = { analyzer: createAnalyzer(), tracker: createBehaviorTracker({ speedLimit }) };
        perVehicleDrivers.set(who, entry);
      }
      entry.analyzer.push(p);
      entry.tracker.push(p);
    }
    analysisByVehicle.set(id, analyzer.finish());
    behaviorByVehicle.set(id, tracker.finish());
    if (fuelTracker) fuelLevelByVehicle.set(id, fuelTracker.finish());

    for (const [who, entry] of perVehicleDrivers) {
      const slot = perDriver.get(who) || { analyses: [], behaviors: [], vehicles: new Set() };
      slot.analyses.push(entry.analyzer.finish());
      slot.behaviors.push(entry.tracker.finish());
      slot.vehicles.add(vehicle.registrationNumber);
      perDriver.set(who, slot);
    }
  }

  // fuel purchases and alerts in the same period, per vehicle: summed by the database
  const fuelByVehicle = new Map();
  (await DataEngine.group('fuels', { date: { $gte: from, $lte: to } }, { by: ['vehicle'], sum: { liters: 'quantity', cost: 'totalCost' } }))
    .forEach((g) => fuelByVehicle.set(g.key.vehicle, { liters: g.liters, cost: g.cost }));

  const alertsByVehicle = new Map();
  (await DataEngine.group(
    'notifications',
    { createdAt: { $gte: from, $lte: to }, type: { $in: ALERT_TYPES } },
    { by: ['relatedEntityId', 'type'] }
  )).forEach((g) => {
    const entry = alertsByVehicle.get(g.key.relatedEntityId) || { speeding: 0, geofence: 0 };
    if (g.key.type === 'speeding') entry.speeding += g.count;
    else entry.geofence += g.count;
    alertsByVehicle.set(g.key.relatedEntityId, entry);
  });

  const rows = vehicles.map((vehicle) => {
    const id = String(vehicle._id);
    const analysis = analysisByVehicle.get(id);
    const fuel = fuelByVehicle.get(id) || { liters: 0, cost: 0 };
    const alertCounts = alertsByVehicle.get(id) || { speeding: 0, geofence: 0 };
    const behavior = behaviorByVehicle.get(id);
    const graded = scoreDriving({ ...analysis, ...behavior });
    const level = fuelLevelByVehicle.get(id) || null;
    return {
      // tank sensor: level, refuelling, drain and the litres burnt (null without a sensor / without data)
      fuelSensor: level ? { sensorName: level.sensorName, unit: level.unit, startL: level.startL, endL: level.endL, refuelL: level.refuelL, refuelCount: level.refuelCount, drainL: level.drainL, drainCount: level.drainCount, consumedL: level.consumedL, thresholdL: level.thresholdL } : null,
      fuelLevel: level,
      // litres per 100 km from the sensor (needs some distance to mean anything)
      sensorLPer100: level && analysis.distanceKm >= 5 ? round((level.consumedL / analysis.distanceKm) * 100, 1) : null,
      vehicleId: id,
      registrationNumber: vehicle.registrationNumber,
      brand: vehicle.brand,
      model: vehicle.model,
      ...analysis,
      fuelLiters: round(fuel.liters, 1),
      fuelCost: Math.round(fuel.cost),
      // km per litre from GPS distance and fuel purchases in the same period (only meaningful over longer periods)
      kmPerLiter: fuel.liters > 0 && analysis.distanceKm > 0 ? round(analysis.distanceKm / fuel.liters, 2) : null,
      speedingAlerts: alertCounts.speeding,
      geofenceAlerts: alertCounts.geofence,
      // driving behaviour
      ...behavior,
      idlePercent: idlePercent(analysis.drivingMin, analysis.idleMin),
      idleFuelLiters: round((analysis.idleMin / 60) * idleLph, 1),
      score: graded?.score ?? null,
      grade: graded?.grade ?? null
    };
  });

  const drivers = [...perDriver.entries()]
    .map(([who, slot]) => {
      const total = (list, key) => list.reduce((sum, x) => sum + (x[key] || 0), 0);
      const row = {
        driverId: who || null,
        name: who ? driverNames.get(who) || null : null,
        vehicles: [...slot.vehicles].sort(),
        distanceKm: round(total(slot.analyses, 'distanceKm'), 1),
        tripCount: total(slot.analyses, 'tripCount'),
        drivingMin: total(slot.analyses, 'drivingMin'),
        idleMin: total(slot.analyses, 'idleMin'),
        maxSpeed: slot.analyses.reduce((m, a) => Math.max(m, a.maxSpeed), 0),
        speedingMin: round(total(slot.behaviors, 'speedingMin'), 1),
        speedingEvents: total(slot.behaviors, 'speedingEvents'),
        harshBrake: total(slot.behaviors, 'harshBrake'),
        harshAccel: total(slot.behaviors, 'harshAccel')
      };
      const graded = scoreDriving(row);
      return { ...row, idlePercent: idlePercent(row.drivingMin, row.idleMin), score: graded?.score ?? null, grade: graded?.grade ?? null };
    })
    .filter((d) => d.distanceKm > 0 || d.drivingMin > 0);

  // fleet totals and daily distance
  const dailyTotals = new Map();
  rows.forEach((r) => r.daily.forEach((d) => dailyTotals.set(d.date, (dailyTotals.get(d.date) || 0) + d.distanceKm)));
  const dailyAll = [];
  // include days without movement so the chart has no holes
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
    const key = dayKey(t);
    if (!dailyAll.some((d) => d.date === key)) dailyAll.push({ date: key, distanceKm: round(dailyTotals.get(key) || 0, 1) });
  }
  const lastKey = dayKey(to.getTime());
  if (!dailyAll.some((d) => d.date === lastKey)) dailyAll.push({ date: lastKey, distanceKm: round(dailyTotals.get(lastKey) || 0, 1) });

  const sum = (key) => rows.reduce((total, r) => total + (r[key] || 0), 0);
  const fuelLiters = sum('fuelLiters');
  const distanceKm = sum('distanceKm');
  const summary = {
    vehicles: rows.length,
    activeVehicles: rows.filter((r) => r.pointCount > 0).length,
    distanceKm: round(distanceKm, 1),
    tripCount: sum('tripCount'),
    drivingMin: sum('drivingMin'),
    stopMin: sum('stopMin'),
    idleMin: sum('idleMin'),
    maxSpeed: rows.reduce((m, r) => Math.max(m, r.maxSpeed), 0),
    speedingAlerts: sum('speedingAlerts'),
    geofenceAlerts: sum('geofenceAlerts'),
    fuelLiters: round(fuelLiters, 1),
    fuelCost: sum('fuelCost'),
    kmPerLiter: fuelLiters > 0 && distanceKm > 0 ? round(distanceKm / fuelLiters, 2) : null,
    speedingMin: round(sum('speedingMin'), 1),
    harshBrake: sum('harshBrake'),
    harshAccel: sum('harshAccel'),
    sensorVehicles: rows.filter((r) => r.fuelSensor).length,
    sensorConsumedL: round(rows.reduce((t, r) => t + (r.fuelSensor?.consumedL || 0), 0), 1),
    sensorRefuelL: round(rows.reduce((t, r) => t + (r.fuelSensor?.refuelL || 0), 0), 1),
    sensorDrainL: round(rows.reduce((t, r) => t + (r.fuelSensor?.drainL || 0), 0), 1),
    sensorDrainCount: rows.reduce((t, r) => t + (r.fuelSensor?.drainCount || 0), 0),
    idlePercent: idlePercent(sum('drivingMin'), sum('idleMin')),
    idleFuelLiters: round(sum('idleFuelLiters'), 1),
    // priced at the average fuel price paid in the same period; unknown when no fuel was bought
    idleFuelCost: fuelLiters > 0 ? Math.round(sum('idleFuelLiters') * (sum('fuelCost') / fuelLiters)) : null
  };
  // fleet score: the vehicles' scores weighted by the distance they drove
  const scored = rows.filter((r) => r.score !== null);
  const scoredKm = scored.reduce((t, r) => t + r.distanceKm, 0);
  summary.avgScore = scoredKm > 0 ? Math.round(scored.reduce((t, r) => t + r.score * r.distanceKm, 0) / scoredKm) : null;
  summary.avgGrade = summary.avgScore === null ? null : gradeOf(summary.avgScore);

  return { rows, drivers, summary, daily: dailyAll.sort((a, b) => (a.date < b.date ? -1 : 1)) };
}

// @desc GPS usage report: distance, trips, stops, speeding and fuel per vehicle
// @route GET /api/reports/gps?from=&to=&vehicleId=
export const getGpsReport = async (req, res, next) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ success: false, message: range.error });

    const { vehicleId } = req.query;
    if (vehicleId && !(await DataEngine.findById('vehicles', vehicleId))) {
      return res.status(404).json({ success: false, message: 'Vehicle not found' });
    }

    const report = await buildGpsReport({ from: range.from, to: range.to, vehicleId, org: req.org });
    const detail = vehicleId ? report.rows[0] : null;

    res.status(200).json({
      success: true,
      data: {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        summary: report.summary,
        drivers: report.drivers.sort((a, b) => b.distanceKm - a.distanceKm),
        daily: detail ? detail.daily : report.daily,
        // trips and stops are only returned for a single vehicle (they can be long lists)
        vehicles: report.rows.map(({ trips, stops, daily, fuelLevel, ...row }) => row).sort((a, b) => b.distanceKm - a.distanceKm),
        trips: detail ? detail.trips.slice(-500).reverse() : undefined,
        stops: detail ? detail.stops.slice(-500).reverse() : undefined,
        fuelLevel: detail ? detail.fuelLevel : undefined
      }
    });
  } catch (error) {
    next(error);
  }
};

// CSV cells starting with = + - @ are executed as formulas by spreadsheet programs
const cell = (value) => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

// @desc CSV export of the GPS report ("vehicles" summary, or "trips" / "stops" of one vehicle)
// @route GET /api/reports/gps.csv?from=&to=&vehicleId=&type=vehicles|trips|stops
export const exportGpsReport = async (req, res, next) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ success: false, message: range.error });
    const { vehicleId } = req.query;
    const type = ['trips', 'stops', 'drivers'].includes(req.query.type) ? req.query.type : 'vehicles';
    if (['trips', 'stops'].includes(type) && !vehicleId) {
      return res.status(400).json({ success: false, message: 'vehicleId is required for trips and stops' });
    }
    if (vehicleId && !(await DataEngine.findById('vehicles', vehicleId))) {
      return res.status(404).json({ success: false, message: 'Vehicle not found' });
    }

    const report = await buildGpsReport({ from: range.from, to: range.to, vehicleId, org: req.org });
    // column titles in the language the page is shown in (?lang=), else the user's own language
    const lang = ['mn', 'en'].includes(req.query.lang) ? req.query.lang : req.user?.language === 'en' ? 'en' : 'mn';
    const t = (list) => list.map((text) => translate(lang, text));
    let csv;
    if (type === 'trips') {
      csv = toCsv(
        t(['Start', 'End', 'Distance km', 'Duration min', 'Max speed km/h', 'Avg speed km/h', 'Start lat', 'Start lng', 'End lat', 'End lng']),
        report.rows[0].trips.map((x) => [x.start, x.end, x.distanceKm, x.durationMin, x.maxSpeed, x.avgSpeed, x.startLat, x.startLng, x.endLat, x.endLng])
      );
    } else if (type === 'stops') {
      csv = toCsv(
        t(['Start', 'End', 'Duration min', 'Idling (engine on)', 'Lat', 'Lng']),
        report.rows[0].stops.map((x) => [x.start, x.end, x.durationMin, translate(lang, x.idle ? 'yes' : 'no'), x.lat, x.lng])
      );
    } else if (type === 'drivers') {
      csv = toCsv(
        t(['Driver', 'Vehicles', 'Distance km', 'Trips', 'Driving min', 'Idling min', 'Idling %', 'Max speed km/h', 'Speeding min', 'Harsh braking', 'Harsh acceleration', 'Score', 'Grade']),
        report.drivers
          .sort((a, b) => b.distanceKm - a.distanceKm)
          .map((d) => [d.name || translate(lang, 'Driver not assigned'), d.vehicles.join(' '), d.distanceKm, d.tripCount, d.drivingMin, d.idleMin, d.idlePercent, d.maxSpeed, d.speedingMin, d.harshBrake, d.harshAccel, d.score, d.grade])
      );
    } else {
      csv = toCsv(
        t(['Vehicle', 'Distance km', 'Trips', 'Driving min', 'Stopped min', 'Idling min', 'Max speed km/h', 'Avg speed km/h', 'Speeding alerts', 'Geofence alerts', 'Fuel litres', 'Fuel cost', 'km per litre', 'Idling %', 'Idling fuel litres (est.)', 'Speeding min', 'Harsh braking', 'Harsh acceleration', 'Score', 'Grade', 'Sensor: fuel burnt litres', 'Sensor: refuelled litres', 'Sensor: drained litres', 'Sensor: litres per 100 km']),
        report.rows.map((r) => [r.registrationNumber, r.distanceKm, r.tripCount, r.drivingMin, r.stopMin, r.idleMin, r.maxSpeed, r.avgSpeed, r.speedingAlerts, r.geofenceAlerts, r.fuelLiters, r.fuelCost, r.kmPerLiter, r.idlePercent, r.idleFuelLiters, r.speedingMin, r.harshBrake, r.harshAccel, r.score, r.grade, r.fuelSensor?.consumedL, r.fuelSensor?.refuelL, r.fuelSensor?.drainL, r.sensorLPer100])
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gps-${type}-${range.from.toISOString().slice(0, 10)}_${range.to.toISOString().slice(0, 10)}.csv"`);
    res.status(200).send(csv);
  } catch (error) {
    next(error);
  }
};
