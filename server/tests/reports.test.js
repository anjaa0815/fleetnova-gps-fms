import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeAvlPacket, encodeLogin } from '../gps/protocols/teltonika.js';
import { analyzePoints, createAnalyzer } from '../reports/gpsAnalysis.js';
import { createBehaviorTracker, scoreDriving } from '../reports/driving.js';
import { isReportDue, periodFor } from '../reports/reportPeriod.js';
import { renderReportEmail } from '../reports/reportEmail.js';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 3500 + Math.floor(Math.random() * 90);
const TCP_PORT = 6400 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-reports-test-${process.pid}.json`);
const MIN = 60 * 1000;

let server;

// ---------------------------------------------------------------------------------------------
// Pure analysis
// ---------------------------------------------------------------------------------------------
const T0 = Date.parse('2026-09-20T02:00:00Z'); // 10:00 in Ulaanbaatar
const pt = (minute, lat, speed, ignition = true, lng = 106.9) => ({ timestamp: T0 + minute * MIN, lat, lng, speed, ignition });

// 6 movement segments of 0.01 degrees (1.112 km): trip, red light, trip, 10 minute stop with the engine on, trip
const scenario = () => [
  pt(0, 47.90, 0), pt(1, 47.91, 50), pt(2, 47.92, 50),
  pt(3, 47.92, 0), pt(4, 47.92, 0), // red light: no stop
  pt(5, 47.93, 50), pt(6, 47.94, 50),
  ...Array.from({ length: 11 }, (_, i) => pt(7 + i, 47.94, 0)), // minutes 7..17 stationary
  pt(18, 47.95, 50), pt(19, 47.96, 50)
];

test('streaming analyzer gives the same result as analyzing the whole list, glitches inside a pause included', () => {
  const T0 = Date.UTC(2026, 0, 1);
  const q = (min, lat, speed, ignition) => ({ lat, lng: 106.9, speed, ignition, timestamp: T0 + min * 60000 });
  // moving, a 12 minute pause with the engine on (one glitch reading "ignition off" in the middle), moving again
  const points = [q(0, 47.90, 50, true), q(1, 47.91, 50, true), q(2, 47.91, 0, true), q(4, 47.91, 0, true), q(5, 60.0, 0, false),
    q(7, 47.91, 0, true), q(9, 47.91, 0, true), q(14, 47.91, 0, true), q(15, 47.92, 50, true)];
  const whole = analyzePoints(points);
  assert.equal(whole.stops.length, 1);
  assert.equal(whole.stops[0].durationMin, 12);
  assert.equal(whole.stops[0].idle, true);
  assert.equal(whole.pointCount, 9); // the glitch is a received point, only its position is ignored

  const analyzer = createAnalyzer();
  points.forEach((p) => analyzer.push(p));
  assert.deepEqual(analyzer.finish(), whole);
  assert.deepEqual(createAnalyzer().finish(), analyzePoints([]));
});

test('trips, stops and distance', () => {
  const r = analyzePoints(scenario());
  assert.equal(r.tripCount, 2); // the red light does not split the first trip
  assert.ok(Math.abs(r.distanceKm - 6.7) < 0.05, `distance ${r.distanceKm}`);
  assert.ok(Math.abs(r.trips[0].distanceKm - 4.45) < 0.02);
  assert.ok(Math.abs(r.trips[1].distanceKm - 2.22) < 0.02);
  assert.equal(r.stops.length, 1);
  assert.equal(r.stops[0].durationMin, 10);
  assert.equal(r.stops[0].idle, true);
  assert.equal(r.idleMin, 10);
  assert.equal(r.stopMin, 10);
  assert.equal(r.maxSpeed, 50);
  assert.equal(r.drivingMin, 6);
  assert.equal(r.pointCount, 20);
  assert.equal(r.daily.length, 1);
  assert.equal(r.daily[0].date, '2026-09-20');
  assert.ok(Math.abs(r.daily[0].distanceKm - r.distanceKm) < 0.05);
});

test('a stop with the engine off is not idling', () => {
  const points = scenario().map((p) => (p.speed === 0 && p.timestamp > T0 + 6 * MIN ? { ...p, ignition: false } : p));
  const r = analyzePoints(points);
  assert.equal(r.stops.length, 1);
  assert.equal(r.stops[0].idle, false);
  assert.equal(r.idleMin, 0);
  assert.equal(r.stopMin, 10);
});

test('GPS drift while parked adds no distance', () => {
  const parked = Array.from({ length: 30 }, (_, i) => pt(i, 47.9 + (i % 2) * 0.0003, 0));
  const r = analyzePoints(parked);
  assert.equal(r.distanceKm, 0);
  assert.equal(r.tripCount, 0);
  assert.equal(r.stops.length, 1);
  assert.equal(r.stops[0].durationMin, 29);
});

test('data gaps break trips and are not counted as distance; glitches are ignored', () => {
  const r = analyzePoints([
    pt(0, 47.90, 50), pt(1, 47.91, 50), pt(2, 47.92, 50),
    pt(90, 48.50, 50), // 90 minutes of silence, then far away: nothing is assumed about the gap
    pt(91, 48.51, 50), pt(92, 48.52, 50)
  ]);
  assert.equal(r.tripCount, 2);
  assert.ok(Math.abs(r.distanceKm - 4.45) < 0.05, `distance ${r.distanceKm}`);

  const glitch = analyzePoints([pt(0, 47.90, 50), pt(1, 47.91, 50), pt(2, 60.0, 50), pt(3, 47.92, 50), pt(4, 47.93, 50)]);
  assert.ok(glitch.distanceKm < 5, `glitch distance ${glitch.distanceKm}`);
  assert.equal(glitch.tripCount, 1);
});

test('tiny movements are not trips and a stop that is still going on is reported', () => {
  const tiny = analyzePoints([pt(0, 47.9, 0), pt(1, 47.9002, 5), pt(2, 47.9002, 0)]);
  assert.equal(tiny.tripCount, 0);

  const ongoing = analyzePoints([pt(0, 47.90, 50), pt(1, 47.91, 50), pt(2, 47.91, 0), pt(10, 47.91, 0)]);
  assert.equal(ongoing.tripCount, 1);
  assert.equal(ongoing.stops.length, 1);
  assert.equal(ongoing.stops[0].durationMin, 8);

  const empty = analyzePoints([]);
  assert.equal(empty.distanceKm, 0);
  assert.equal(empty.firstSeen, null);
});

test('distance is split between local days (Ulaanbaatar is UTC+8)', () => {
  // local midnight = 16:00 UTC
  const base = Date.parse('2026-09-20T15:58:00Z');
  const p = (m, lat) => ({ timestamp: base + m * MIN, lat, lng: 106.9, speed: 60, ignition: true });
  const r = analyzePoints([p(0, 47.90), p(1, 47.91), p(2, 47.92), p(3, 47.93), p(4, 47.94)]);
  assert.deepEqual(r.daily.map((d) => d.date), ['2026-09-20', '2026-09-21']);
  assert.ok(r.daily[0].distanceKm > 0 && r.daily[1].distanceKm > 0);
});

// ---------------------------------------------------------------------------------------------
// Driving behaviour, score, scheduled report
// ---------------------------------------------------------------------------------------------
const reading = (seconds, speed) => ({ timestamp: T0 + seconds * 1000, lat: 47.9, lng: 106.9, speed, ignition: true });
const behavior = (points, speedLimit = 0) => {
  const tracker = createBehaviorTracker({ speedLimit });
  points.forEach((p) => tracker.push(p));
  return tracker.finish();
};

test('harsh braking and acceleration come from the speed change of close readings, one event per action', () => {
  // 80 -> 40 -> 0 in 5 s steps is one continuous hard stop (8 km/h per second is below the threshold, 9 is not)
  const stop = behavior([reading(0, 80), reading(4, 40), reading(8, 0)]);
  assert.equal(stop.harshBrake, 1, 'two hard readings in a row are one braking action');
  assert.equal(stop.harshAccel, 0);
  assert.equal(behavior([reading(0, 80), reading(5, 40)]).harshBrake, 0, '8 km/h per second is not harsh');
  assert.equal(behavior([reading(0, 80), reading(4, 40), reading(20, 80), reading(24, 40)]).harshBrake, 2, 'two separate actions');

  const launch = behavior([reading(0, 0), reading(5, 50), reading(10, 51)]);
  assert.equal(launch.harshAccel, 1);
  assert.equal(launch.harshBrake, 0);

  // readings far apart say nothing about the acceleration between them; walking pace is noise
  assert.equal(behavior([reading(0, 100), reading(60, 0)]).harshBrake, 0);
  assert.equal(behavior([reading(0, 15), reading(2, 0)]).harshBrake, 0);
});

test('speeding needs two readings over the limit, counts the time and is off without a limit', () => {
  const run = [reading(0, 60), reading(30, 100), reading(60, 100), reading(90, 100), reading(120, 60)];
  const r = behavior(run, 80);
  assert.equal(r.speedingEvents, 1);
  assert.equal(r.speedingMin, 1, 'confirmed on the second reading: 30 s + 30 s');
  assert.deepEqual(behavior(run, 0), { speedingEvents: 0, speedingMin: 0, harshBrake: 0, harshAccel: 0 });

  const spike = behavior([reading(0, 60), reading(30, 140), reading(60, 60)], 80);
  assert.equal(spike.speedingEvents, 0, 'a single spike is not speeding');
  // a tracker that went silent for an hour does not count the silence
  assert.equal(behavior([reading(0, 100), reading(30, 100), reading(3600, 100)], 80).speedingMin, 2.5);
});

test('driving score: needs 5 km, caps each penalty, and grades', () => {
  const clean = { distanceKm: 100, drivingMin: 100, idleMin: 0, speedingMin: 0, harshBrake: 0, harshAccel: 0 };
  assert.deepEqual(scoreDriving(clean), { score: 100, grade: 'A' });
  assert.equal(scoreDriving({ ...clean, distanceKm: 4.9 }), null);
  assert.equal(scoreDriving({ ...clean, distanceKm: 5 }).score, 100);
  assert.equal(scoreDriving({ ...clean, speedingMin: 10 }).score, 80); // 10 % speeding = 20 points
  assert.equal(scoreDriving({ ...clean, harshBrake: 4 }).score, 90); // 4 per 100 km = 10 points
  assert.equal(scoreDriving({ ...clean, idleMin: 100 }).score, 85); // standing half the engine-on time: capped at 15
  assert.equal(scoreDriving({ ...clean, idleMin: 20 }).score, 92); // 16.7 % idle = 8.3 points
  const worst = scoreDriving({ distanceKm: 50, drivingMin: 60, idleMin: 600, speedingMin: 60, harshBrake: 100, harshAccel: 100 });
  assert.deepEqual(worst, { score: 10, grade: 'D' }, 'penalties stop at 40 + 35 + 15');
  assert.equal(scoreDriving({ ...clean, speedingMin: 5 }).grade, 'A'); // 90
  assert.equal(scoreDriving({ ...clean, speedingMin: 7.5 }).grade, 'B'); // 85
  assert.equal(scoreDriving({ ...clean, speedingMin: 15 }).grade, 'C'); // 70
});

test('report periods follow the local morning (Ulaanbaatar, 08:00) and a report is due once per period', () => {
  const morning = Date.parse('2026-12-14T00:30:00Z'); // Monday 08:30 local
  const early = Date.parse('2026-12-13T23:30:00Z'); // Monday 07:30 local: the day has not turned over yet

  const daily = periodFor('daily', morning);
  assert.equal(daily.key, 'd:2026-12-14');
  assert.equal(daily.label, '2026-12-13');
  assert.equal(daily.from.toISOString(), '2026-12-12T16:00:00.000Z');
  assert.equal(daily.to.toISOString(), '2026-12-13T16:00:00.000Z');

  const weekly = periodFor('weekly', morning);
  assert.equal(weekly.key, 'w:2026-12-14');
  assert.equal(weekly.label, '2026-12-07 – 2026-12-13');
  assert.equal(weekly.from.toISOString(), '2026-12-06T16:00:00.000Z');
  assert.equal(weekly.to.toISOString(), '2026-12-13T16:00:00.000Z');

  assert.equal(periodFor('daily', early).key, 'd:2026-12-13');
  assert.equal(periodFor('weekly', early).key, 'w:2026-12-07');
  assert.equal(periodFor('weekly', Date.parse('2026-12-16T05:00:00Z')).key, 'w:2026-12-14', 'midweek is still the same week');

  const on = { enabled: true, frequency: 'daily', lastSentKey: 'd:2026-12-13' };
  assert.equal(isReportDue(on, morning), true);
  assert.equal(isReportDue(on, early), false, 'that period was sent already');
  assert.equal(isReportDue({ ...on, lastSentKey: 'd:2026-12-14' }, morning), false);
  assert.equal(isReportDue({ ...on, enabled: false }, morning), false);
  assert.equal(isReportDue(undefined, morning), false);
  assert.equal(isReportDue({ enabled: true, frequency: 'weekly', lastSentKey: 'd:2026-12-14' }, morning), true, 'a changed rhythm is not mistaken for a sent report');
});

test('the report email: numbers, who needs attention, and the language', () => {
  const report = {
    summary: { vehicles: 3, activeVehicles: 2, distanceKm: 412.5, tripCount: 9, drivingMin: 485, idleMin: 95, idlePercent: 16.4, idleFuelLiters: 3.2, idleFuelCost: 9600,
      speedingMin: 22.5, harshBrake: 4, harshAccel: 2, avgScore: 78, avgGrade: 'B' },
    drivers: [
      { name: 'Бат', score: 52, grade: 'D', speedingMin: 20, harshBrake: 3, harshAccel: 1, idlePercent: 30 },
      { name: 'Болд', score: 95, grade: 'A', speedingMin: 0, harshBrake: 0, harshAccel: 0, idlePercent: 2 },
      { name: null, score: 40, grade: 'D', speedingMin: 5, harshBrake: 0, harshAccel: 0, idlePercent: 50 }
    ],
    rows: [
      { registrationNumber: '1109 УБЗ', idleMin: 70, idlePercent: 25, pointCount: 500 },
      { registrationNumber: '2201 УБА', idleMin: 10, idlePercent: 3, pointCount: 400 },
      { registrationNumber: '3305 УБГ', idleMin: 0, idlePercent: 0, pointCount: 0 }
    ]
  };
  const org = { name: 'Тест ХХК', settings: { speedLimitKmh: 80 } };
  const en = renderReportEmail({ org, report, frequency: 'weekly', label: '2026-12-07 – 2026-12-13', lang: 'en' });
  assert.equal(en.subject, '[Hutuch GPS] Weekly GPS report: 2026-12-07 – 2026-12-13');
  for (const line of ['Distance: 412.5 km, trips: 9', 'Vehicles with data: 2 of 3', 'Driving time: 8 h 5 min', 'Idling: 1 h 35 min (16.4% of the engine-on time), about 3.2 litres of fuel (9,600 ₮)',
    'Over the speed limit of 80 km/h: 23 min', 'Harsh braking: 4, harsh acceleration: 2', 'Fleet driving score: 78 (B)']) {
    assert.ok(en.text.includes(line), `missing: ${line}\n${en.text}`);
  }
  assert.ok(en.text.includes('1. Бат: 52 (D)'), 'the lowest named driver first');
  assert.ok(!en.text.includes('Болд'), 'a driver scoring 90 or more is not listed');
  assert.ok(!en.text.includes('null'), 'a driver without a name is not listed');
  assert.ok(en.text.includes('1. 1109 УБЗ: 1 h 10 min (25%)') && !en.text.includes('2201 УБА: '), 'only vehicles idling 30+ minutes');
  assert.ok(en.text.includes('No GPS data in this period: 3305 УБГ'));

  const mn = renderReportEmail({ org, report, frequency: 'daily', label: '2026-12-13', lang: 'mn' });
  assert.equal(mn.subject, '[Hutuch GPS] Өдрийн GPS тайлан: 2026-12-13');
  assert.ok(mn.text.includes('Зам: 412.5 км, рейс: 9'));
  assert.ok(mn.text.includes('Жолоодсон хугацаа: 8 ц 5 мин'));
  assert.ok(!/[{}]/.test(mn.text), 'every placeholder is filled');

  // no speed limit: that line is left out; nothing scored: no score line
  const quiet = renderReportEmail({ org: { name: 'X', settings: {} }, report: { ...report, summary: { ...report.summary, avgScore: null, idleFuelCost: null }, drivers: [], rows: [] }, frequency: 'daily', label: 'd', lang: 'en' });
  assert.ok(!quiet.text.includes('speed limit') && !quiet.text.includes('score') && !quiet.text.includes('₮'));
});

// ---------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------
async function api(method, route, { token, body, raw } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (raw) return res;
  return { status: res.status, body: await res.json() };
}

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not start');
}

function tracker() {
  const socket = net.connect(TCP_PORT, '127.0.0.1');
  const chunks = [];
  let waiter = null;
  socket.on('data', (d) => { chunks.push(d); waiter?.(); });
  socket.on('error', () => {});
  const next = (bytes) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No reply')), 4000);
    waiter = () => {
      const have = Buffer.concat(chunks);
      if (have.length >= bytes) { clearTimeout(timer); chunks.length = 0; resolve(have.subarray(0, bytes)); }
    };
    waiter();
  });
  return {
    login: async (imei) => { socket.write(encodeLogin(imei)); return (await next(1))[0]; },
    send: async (records) => { socket.write(encodeAvlPacket(records)); return (await next(4)).readUInt32BE(0); },
    close: () => socket.destroy()
  };
}

let imeiCounter = 0;
const nextImei = () => `35630704277${String(1000 + imeiCounter++)}`;
const signUp = async (org, email) => {
  const res = await api('POST', '/auth/register', { body: { organizationName: org, name: 'Admin', email, password: 'password123' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

before(async () => {
  fs.rmSync(DATA_FILE, { force: true });
  server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(HTTP_PORT), HOST: '127.0.0.1',
      GPS_TCP_PORT: String(TCP_PORT), GT06_TCP_PORT: '0', GPS_TCP_HOST: '127.0.0.1', JWT_SECRET: 'test-secret', RATE_LIMIT_DISABLED: 'true', REQUIRE_EMAIL_VERIFICATION: 'false', FLEETNOVA_DATA_FILE: DATA_FILE, ...dbEnv()
    },
    stdio: 'ignore'
  });
  await waitForServer();
});

after(() => {
  server?.kill();
  fs.rmSync(DATA_FILE, { force: true });
});

test('GPS report API: totals, trips, stops, fuel, alerts, CSV and access rules', async () => {
  const a = await signUp('Report A', 'a@reports.example');
  const b = await signUp('Report B', 'b@reports.example');
  const vehicle = (reg) => ({ registrationNumber: reg, vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' });
  const va = (await api('POST', '/vehicles', { token: a.token, body: vehicle('RPT 1') })).body.data;
  const idle = (await api('POST', '/vehicles', { token: a.token, body: vehicle('=1+1') })).body.data; // never moves; CSV formula guard
  const vb = (await api('POST', '/vehicles', { token: b.token, body: vehicle('RPT 2') })).body.data;
  const imei = nextImei();
  await api('POST', '/devices', { token: a.token, body: { name: 'T', imei, vehicle: va._id } });

  const t = tracker();
  assert.equal(await t.login(imei), 1);

  // the scenario from the unit test, 3 hours ago (as GPS records with an ignition IO)
  const start = Date.now() - 3 * 60 * MIN;
  const record = (p) => ({
    timestamp: new Date(start + (p.timestamp - T0)), lat: p.lat, lng: p.lng, speed: p.speed,
    altitude: 1300, heading: 0, satellites: 9, io: { 239: p.ignition ? 1 : 0 }
  });
  const points = scenario().map(record);
  assert.equal(await t.send(points.slice(0, 10)), 10);
  assert.equal(await t.send(points.slice(10)), 10);

  // plus two live reports above the speed limit (-> one speeding alert)
  await api('PUT', '/organization', { token: a.token, body: { settings: { speedLimitKmh: 90 } } });
  const live = (s, lat) => ({ timestamp: new Date(Date.now() - 90 * 1000 + s * 30000), lat, lng: 106.9, speed: 120, altitude: 0, heading: 0, satellites: 9, io: { 239: 1 } });
  assert.equal(await t.send([live(1, 47.99), live(2, 47.992)]), 2);

  // a fuel purchase in the period
  const fuel = await api('POST', '/fuel', {
    token: a.token,
    body: { vehicleId: va._id, date: new Date(Date.now() - 2 * 60 * MIN).toISOString(), fuelType: 'Diesel', quantity: 50, pricePerLiter: 3000, odometerReading: 1000, fuelStation: 'S' }
  });
  assert.equal(fuel.status, 201, JSON.stringify(fuel.body));

  const range = `from=${encodeURIComponent(new Date(Date.now() - 4 * 60 * MIN).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + MIN).toISOString())}`;

  const fleet = await api('GET', `/reports/gps?${range}`, { token: a.token });
  assert.equal(fleet.status, 200, JSON.stringify(fleet.body));
  const s = fleet.body.data.summary;
  assert.equal(s.vehicles, 2);
  assert.equal(s.activeVehicles, 1);
  assert.equal(s.tripCount, 3);
  assert.ok(Math.abs(s.distanceKm - 6.9) < 0.2, `distance ${s.distanceKm}`);
  assert.equal(s.maxSpeed, 120);
  assert.equal(s.idleMin, 10);
  assert.equal(s.speedingAlerts, 1);
  assert.equal(s.fuelLiters, 50);
  assert.equal(s.fuelCost, 150000);
  assert.ok(s.kmPerLiter > 0.1 && s.kmPerLiter < 0.2);
  assert.equal(fleet.body.data.trips, undefined); // lists only for a single vehicle
  const row = fleet.body.data.vehicles.find((v) => v.registrationNumber === 'RPT 1');
  assert.equal(row.tripCount, 3);

  // driving behaviour: the two live readings at 120 km/h over the limit of 90 are one speeding event of 30 s
  assert.equal(row.speedingEvents, 1);
  assert.equal(row.speedingMin, 0.5);
  assert.equal(row.harshBrake + row.harshAccel, 0, 'readings a minute apart show no harsh events');
  assert.equal(s.speedingMin, 0.5);
  // 10 idle minutes against about 6.5 driving minutes: far more than half of the engine-on time
  assert.ok(row.idlePercent > 55 && row.idlePercent < 65, `idle ${row.idlePercent}`);
  assert.equal(row.idleFuelLiters, 0.3); // 10 min at the default 2 l/h
  assert.equal(s.idleFuelLiters, 0.3);
  assert.equal(s.idleFuelCost, 900); // priced at the 3000 per litre paid for fuel in the period
  assert.ok(row.score !== null && row.score < 80 && ['C', 'D'].includes(row.grade), `score ${row.score}`);
  assert.equal(s.avgScore, row.score, 'one scored vehicle: the fleet score is its score');
  assert.equal(fleet.body.data.vehicles.find((v) => v.vehicleId === idle._id).score, null, 'no driving, no score');
  assert.equal(fleet.body.data.vehicles.find((v) => v.vehicleId === idle._id).pointCount, 0);
  assert.ok(fleet.body.data.daily.length >= 1);

  // drivers: nobody is assigned yet, so everything belongs to "nobody known"; assigning one names the row
  assert.deepEqual(fleet.body.data.drivers.map((d) => d.name), [null]);
  assert.equal(fleet.body.data.drivers[0].driverId, null);
  assert.equal(fleet.body.data.drivers[0].score, row.score);
  const driverRec = await api('POST', '/drivers', {
    token: a.token,
    body: { name: 'Бат', email: 'bat@reports.example', phone: '99112233', licenseNumber: 'LIC-R1', licenseExpiry: '2030-01-01' }
  });
  assert.equal(driverRec.status, 201, JSON.stringify(driverRec.body));
  assert.equal((await api('PUT', `/vehicles/${va._id}`, { token: a.token, body: { assignedDriver: driverRec.body.data._id } })).status, 200);
  const named = (await api('GET', `/reports/gps?${range}`, { token: a.token })).body.data.drivers;
  assert.equal(named.length, 1);
  assert.equal(named[0].name, 'Бат');
  assert.deepEqual(named[0].vehicles, ['RPT 1']);
  assert.equal(named[0].score, row.score);
  assert.equal(named[0].speedingMin, 0.5);

  const detail = await api('GET', `/reports/gps?${range}&vehicleId=${va._id}`, { token: a.token });
  assert.equal(detail.body.data.trips.length, 3);
  assert.equal(detail.body.data.stops.length, 1);
  assert.equal(detail.body.data.stops[0].durationMin, 10);
  assert.ok(new Date(detail.body.data.trips[0].start) > new Date(detail.body.data.trips[2].start)); // newest first

  // CSV exports
  const csvRes = await api('GET', `/reports/gps.csv?${range}&lang=en`, { token: a.token, raw: true });
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-type'), /text\/csv/);
  const bytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel reads Cyrillic correctly
  const csv = bytes.toString('utf8').replace(/^\uFEFF/, '');
  assert.ok(csv.startsWith('Vehicle,Distance km,Trips'));
  assert.ok(csv.includes('RPT 1,'));
  assert.ok(csv.includes("'=1+1,"), 'formula-like cells are neutralized');
  // column titles follow ?lang=, and the user's own language when it is absent (new users are Mongolian)
  const mnCsv = (await (await api('GET', `/reports/gps.csv?${range}&lang=mn`, { token: a.token, raw: true })).text()).replace(/^\uFEFF/, '');
  assert.ok(!mnCsv.startsWith('Vehicle,') && /^[А-Яа-яӨөҮү]/.test(mnCsv), 'titles are translated');
  assert.ok(mnCsv.split('\r\n')[0].includes('"Зай, км"'), 'a title containing a comma is quoted');
  const defaultCsv = (await (await api('GET', `/reports/gps.csv?${range}`, { token: a.token, raw: true })).text()).replace(/^\uFEFF/, '');
  assert.equal(defaultCsv.split('\r\n')[0], mnCsv.split('\r\n')[0]);
  const tripsCsv = await (await api('GET', `/reports/gps.csv?${range}&vehicleId=${va._id}&type=trips&lang=en`, { token: a.token, raw: true })).text();
  assert.equal(tripsCsv.trim().split('\r\n').length, 4); // header + 3 trips
  assert.equal((await api('GET', `/reports/gps.csv?${range}&type=trips`, { token: a.token, raw: true })).status, 400);
  const driversCsv = (await (await api('GET', `/reports/gps.csv?${range}&type=drivers&lang=en`, { token: a.token, raw: true })).text()).replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(driversCsv.length, 2);
  assert.ok(driversCsv[0].startsWith('Driver,Vehicles,Distance km'));
  assert.ok(driversCsv[1].startsWith('Бат,RPT 1,'));
  assert.ok(csv.split('\r\n')[0].endsWith('Idling %,Idling fuel litres (est.),Speeding min,Harsh braking,Harsh acceleration,Score,Grade,Sensor: fuel burnt litres,Sensor: refuelled litres,Sensor: drained litres,Sensor: litres per 100 km'));

  // validation, isolation and roles
  assert.equal((await api('GET', '/reports/gps?from=nope', { token: a.token })).status, 400);
  assert.equal((await api('GET', '/reports/gps?from=2026-01-01&to=2026-06-01', { token: a.token })).status, 400);
  assert.equal((await api('GET', `/reports/gps?${range}&vehicleId=${vb._id}`, { token: a.token })).status, 404);
  const other = await api('GET', `/reports/gps?${range}`, { token: b.token });
  assert.equal(other.body.data.summary.distanceKm, 0);
  assert.equal(other.body.data.summary.vehicles, 1);

  const driver = await api('POST', '/auth/users', { token: a.token, body: { name: 'D', email: 'd@reports.example', password: 'password123', role: 'driver' } });
  const driverLogin = await api('POST', '/auth/login', { body: { email: driver.body.data.email, password: 'password123' } });
  assert.equal((await api('GET', `/reports/gps?${range}`, { token: driverLogin.body.data.token })).status, 403);
  assert.equal((await api('GET', `/reports/gps?${range}`)).status, 401);
  t.close();
});

test('each driver gets their own numbers: the trip covering the moment, else the assigned driver', async () => {
  const c = await signUp('Report C', 'c@reports.example');
  const veh = (await api('POST', '/vehicles', { token: c.token, body: { registrationNumber: 'DRV 1', vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const mk = async (n, name) => {
    const res = await api('POST', '/drivers', { token: c.token, body: { name, email: `d${n}@reports-c.example`, phone: `9911${n}${n}${n}${n}`, licenseNumber: `LIC-C${n}`, licenseExpiry: '2030-01-01' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const day = await mk(1, 'Өдрийн жолооч');
  const night = await mk(2, 'Шөнийн жолооч');
  assert.equal((await api('PUT', `/vehicles/${veh._id}`, { token: c.token, body: { assignedDriver: day._id } })).status, 200);

  const imei = nextImei();
  await api('POST', '/devices', { token: c.token, body: { name: 'T', imei, vehicle: veh._id } });
  const t = tracker();
  assert.equal(await t.login(imei), 1);
  const start = Date.now() - 3 * 60 * MIN;
  const record = (p) => ({ timestamp: new Date(start + (p.timestamp - T0)), lat: p.lat, lng: p.lng, speed: p.speed, altitude: 1300, heading: 0, satellites: 9, io: { 239: p.ignition ? 1 : 0 } });
  const points = scenario().map(record);
  assert.equal(await t.send(points.slice(0, 10)), 10);
  assert.equal(await t.send(points.slice(10)), 10);
  t.close();

  // the second driver has a trip over the first 8 minutes (the first 7 minutes of driving), the rest is the assigned driver's
  const trip = await api('POST', '/trips', {
    token: c.token,
    body: { vehicleId: veh._id, driverId: night._id, source: 'A', destination: 'B', startDate: new Date(start - MIN).toISOString(), expectedEndDate: new Date(start + 8 * MIN).toISOString(), distance: 10 }
  });
  assert.equal(trip.status, 201, JSON.stringify(trip.body));

  const range = `from=${encodeURIComponent(new Date(Date.now() - 4 * 60 * MIN).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + MIN).toISOString())}`;
  const res = await api('GET', `/reports/gps?${range}`, { token: c.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const byName = Object.fromEntries(res.body.data.drivers.map((d) => [d.name, d]));
  assert.deepEqual(Object.keys(byName).sort(), ['Шөнийн жолооч', 'Өдрийн жолооч'].sort());
  assert.ok(byName['Шөнийн жолооч'].distanceKm > 4 && byName['Шөнийн жолооч'].distanceKm < 5, `night ${byName['Шөнийн жолооч'].distanceKm}`);
  assert.equal(byName['Шөнийн жолооч'].idleMin, 0);
  assert.ok(byName['Өдрийн жолооч'].distanceKm > 1.5 && byName['Өдрийн жолооч'].distanceKm < 3, `day ${byName['Өдрийн жолооч'].distanceKm}`);
  // the 10 minute stop began while the night driver's trip was still open, so the day driver is credited with the rest of it
  assert.ok(byName['Өдрийн жолооч'].idleMin >= 8 && byName['Өдрийн жолооч'].idleMin <= 10, `day idle ${byName['Өдрийн жолооч'].idleMin}`);
  const total = res.body.data.drivers.reduce((sum, d) => sum + d.distanceKm, 0);
  assert.ok(Math.abs(total - res.body.data.summary.distanceKm) < 0.6, 'the drivers together drove about what the vehicles drove');
});

test('scheduled report settings: validation, normalising, and a test report on demand', async () => {
  const org = await signUp('Report D', 'd@reports-d.example');
  const put = (report) => api('PUT', '/organization', { token: org.token, body: { settings: { report } } });

  const fresh = await api('GET', '/organization', { token: org.token });
  assert.deepEqual(fresh.body.data.settings.report, { enabled: false, frequency: 'weekly', recipients: [] });

  assert.equal((await put({ frequency: 'hourly' })).status, 400);
  assert.equal((await put({ recipients: ['not an email'] })).status, 400);
  assert.equal((await put({ recipients: Array.from({ length: 11 }, (_, i) => `u${i}@example.com`) })).status, 400);
  assert.equal((await api('PUT', '/organization', { token: org.token, body: { settings: { idleFuelLph: 99 } } })).status, 400);
  assert.equal((await api('PUT', '/organization', { token: org.token, body: { settings: { idleFuelLph: -1 } } })).status, 400);

  const saved = await put({ enabled: true, frequency: 'daily', recipients: ' Boss@Example.com; boss@example.com, second@example.com ' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.data.settings.report, { enabled: true, frequency: 'daily', recipients: ['boss@example.com', 'second@example.com'] });
  assert.equal(saved.body.data.settings.report.lastSentKey, undefined, 'internal bookkeeping stays inside');
  assert.equal((await api('PUT', '/organization', { token: org.token, body: { settings: { idleFuelLph: 3.5 } } })).body.data.settings.idleFuelLph, 3.5);
  // MapTiler key: validated, saved, returned
  assert.equal((await api('PUT', '/organization', { token: org.token, body: { settings: { mapTilerKey: 'bad key!' } } })).status, 400);
  assert.equal((await api('PUT', '/organization', { token: org.token, body: { settings: { mapTilerKey: ' AbC_123-xyz ' } } })).body.data.settings.mapTilerKey, 'AbC_123-xyz');
  // other settings do not disturb the report settings
  const after = await api('GET', '/organization', { token: org.token });
  assert.equal(after.body.data.settings.report.enabled, true);
  assert.equal(after.body.data.settings.report.recipients.length, 2);

  // the test report goes to the signed-in administrator, queued like any email, and not twice in a row
  const test1 = await api('POST', '/organization/report/test', { token: org.token });
  assert.equal(test1.status, 200, JSON.stringify(test1.body));
  assert.equal((await api('POST', '/organization/report/test', { token: org.token })).status, 429);
  const log = (await api('GET', '/delivery/log?limit=10', { token: org.token })).body.data;
  const queued = log.filter((d) => d.type === 'gps_report');
  assert.equal(queued.length, 1);
  assert.equal(queued[0].channel, 'email');
  assert.match(queued[0].to, /^d\*+@/); // masked address of the signed-in administrator, not the listed recipients

  const driver = await api('POST', '/auth/users', { token: org.token, body: { name: 'D', email: 'drv@reports-d.example', password: 'password123', role: 'driver' } });
  const driverLogin = await api('POST', '/auth/login', { body: { email: driver.body.data.email, password: 'password123' } });
  assert.equal((await api('POST', '/organization/report/test', { token: driverLogin.body.data.token })).status, 403);
  assert.equal((await api('PUT', '/organization', { token: driverLogin.body.data.token, body: { settings: { report: { enabled: false } } } })).status, 403);
  assert.equal((await api('POST', '/organization/report/test')).status, 401);
});
