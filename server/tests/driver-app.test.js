import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 9000 + Math.floor(Math.random() * 90);
const TCP_PORT = 9100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-driver-app-test-${process.pid}.json`);
let server;

async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
}

before(async () => {
  fs.rmSync(DATA_FILE, { force: true });
  server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(HTTP_PORT), HOST: '127.0.0.1',
      GPS_TCP_PORT: String(TCP_PORT), GT06_TCP_PORT: '0', GPS_TCP_HOST: '127.0.0.1', JWT_SECRET: 'test-secret',
      RATE_LIMIT_DISABLED: 'true', TRACKING_CACHE_MS: '0', REQUIRE_EMAIL_VERIFICATION: 'false', FLEETNOVA_DATA_FILE: DATA_FILE, ...dbEnv()
    },
    stdio: 'ignore'
  });
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 250));
    }
  throw new Error('Server did not start');
});

after(() => {
  server?.kill();
  fs.rmSync(DATA_FILE, { force: true });
});


test('driver app: a driver sees and runs only their own trips and nothing else of the organization', async () => {
  const { token } = (await api('POST', '/auth/register', { body: { organizationName: 'Drive LLC', name: 'Admin', email: 'admin@drive.example', password: 'password123' } })).body.data;
  const mkVehicle = async (plate) => (await api('POST', '/vehicles', { token, body: { registrationNumber: plate, vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const mkDriver = async (name, email, n) => (await api('POST', '/drivers', { token, body: { name, email, phone: `9900${n}`, licenseNumber: `LIC-D${n}`, licenseExpiry: '2030-01-01' } })).body.data;
  const v1 = await mkVehicle('DRV 1'); const v2 = await mkVehicle('DRV 2');
  const d1 = await mkDriver('Driver One', 'one@drive.example', 111); const d2 = await mkDriver('Driver Two', 'two@drive.example', 222);
  const hour = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const mkTrip = async (v, d, dest, startH) => (await api('POST', '/trips', { token, body: { vehicleId: v._id, driverId: d._id, source: 'UB', destination: dest, startDate: hour(startH), expectedEndDate: hour(startH + 5), distance: 100, cargoType: 'Coal' } })).body.data;
  const t1 = await mkTrip(v1, d1, 'Darkhan', 1);
  const t2 = await mkTrip(v2, d2, 'Erdenet', 1);

  const login = async (email) => {
    assert.equal((await api('POST', '/auth/users', { token, body: { name: email, email, password: 'password123', role: 'driver' } })).status, 201);
    return (await api('POST', '/auth/login', { body: { email, password: 'password123' } })).body.data.token;
  };
  const one = await login('one@drive.example');
  const stray = await login('stray@drive.example'); // a login with no Driver record

  // home screen: own trip only, vehicle of that trip
  const home = (await api('GET', '/driver-app/home', { token: one })).body.data;
  assert.equal(home.linked, true);
  assert.equal(home.driver.name, 'Driver One');
  assert.equal(home.activeTrip, null);
  assert.deepEqual(home.upcomingTrips.map((t) => t.destination), ['Darkhan']);
  assert.equal(home.vehicle.registrationNumber, 'DRV 1');
  assert.equal(JSON.stringify(home).includes('Erdenet'), false, 'the other driver\'s trip is not shown');
  assert.equal(JSON.stringify(home).includes('Driver Two'), false);
  assert.equal((await api('GET', '/driver-app/home', { token })).status, 403, 'managers use the normal screens');
  const lone = (await api('GET', '/driver-app/home', { token: stray })).body.data;
  assert.equal(lone.linked, false);
  assert.deepEqual(lone.upcomingTrips, []);

  // trips: own list / detail only; a login without a Driver record sees nothing
  assert.deepEqual((await api('GET', '/trips', { token: one })).body.data.map((t) => t._id), [t1._id]);
  assert.equal((await api('GET', '/trips', { token: stray })).body.data.length, 0);
  assert.equal((await api('GET', `/trips/${t2._id}`, { token: one })).status, 404);
  assert.equal((await api('GET', `/trips/${t1._id}`, { token: one })).status, 200);

  // the rest of the organization's data is closed to drivers
  for (const route of ['/vehicles', '/drivers', '/fuel', '/maintenance', '/expenses', '/dashboard', '/analytics', '/notifications', '/tracking/live']) {
    assert.equal((await api('GET', route, { token: one })).status, 403, route);
  }

  // start / complete: own trips only, in the right order, once
  assert.equal((await api('PUT', `/trips/${t2._id}/start`, { token: one })).status, 404, 'cannot start someone else\'s trip');
  assert.equal((await api('PUT', `/trips/${t1._id}/complete`, { token: one })).status, 400, 'a scheduled trip is not completed');
  assert.equal((await api('PUT', `/trips/${t1._id}/start`, { token: one })).status, 200);
  assert.equal((await api('PUT', `/trips/${t1._id}/start`, { token: one })).status, 400, 'already running');
  const running = (await api('GET', '/driver-app/home', { token: one })).body.data;
  assert.equal(running.activeTrip.destination, 'Darkhan');
  assert.equal(running.driver.status, 'On Trip');

  const done = await api('PUT', `/trips/${t1._id}/complete`, { token: one, body: { fuelUsed: 35, tripExpense: -50, actualEndDate: '2001-01-01' } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data.fuelUsed, 35);
  assert.equal(done.body.data.tripExpense, 0, 'a negative amount is ignored');
  assert.ok(new Date(done.body.data.actualEndDate).getFullYear() > 2020, 'the time is the moment of pressing, not what the phone sent');
  assert.equal((await api('PUT', `/trips/${t1._id}/complete`, { token: one })).status, 400, 'no second completion');
  const mileage = (await api('GET', `/vehicles/${v1._id}`, { token })).body.data.currentMileage;
  assert.equal((await api('PUT', `/trips/${t1._id}/complete`, { token })).status, 400, 'nor by a manager');
  assert.equal((await api('GET', `/vehicles/${v1._id}`, { token })).body.data.currentMileage, mileage, 'mileage counted once');

  const after = (await api('GET', '/driver-app/home', { token: one })).body.data;
  assert.equal(after.activeTrip, null);
  assert.deepEqual(after.recentTrips.map((t) => t.destination), ['Darkhan']);
});

test('driver phone as tracker, and SOS to the managers', async () => {
  const { token } = (await api('POST', '/auth/register', { body: { organizationName: 'Sos LLC', name: 'Boss', email: 'boss@sos.example', password: 'password123' } })).body.data;
  const mkVehicle = async (plate) => (await api('POST', '/vehicles', { token, body: { registrationNumber: plate, vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const mkDriver = async (name, email, n) => (await api('POST', '/drivers', { token, body: { name, email, phone: `9911${n}`, licenseNumber: `LIC-S${n}`, licenseExpiry: '2030-01-01' } })).body.data;
  const hour = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const login = async (email) => {
    await api('POST', '/auth/users', { token, body: { name: email, email, password: 'password123', role: 'driver' } });
    return (await api('POST', '/auth/login', { body: { email, password: 'password123' } })).body.data.token;
  };

  const vPhone = await mkVehicle('SOS 1'); const vTracker = await mkVehicle('SOS 2');
  const dA = await mkDriver('Phone Driver', 'a@sos.example', 1); const dB = await mkDriver('Tracker Driver', 'b@sos.example', 2);
  const phoneDev = (await api('POST', '/devices', { token, body: { name: 'Phone', imei: 'phone-sos-0001', protocol: 'osmand', vehicle: vPhone._id } })).body.data;
  assert.ok(phoneDev, 'osmand device registered');
  assert.equal((await api('POST', '/devices', { token, body: { name: 'Box', imei: '356307042990001', vehicle: vTracker._id } })).status, 201);
  const tA = (await api('POST', '/trips', { token, body: { vehicleId: vPhone._id, driverId: dA._id, source: 'UB', destination: 'Darkhan', startDate: hour(1), expectedEndDate: hour(5), distance: 100 } })).body.data;
  const tB = (await api('POST', '/trips', { token, body: { vehicleId: vTracker._id, driverId: dB._id, source: 'UB', destination: 'Erdenet', startDate: hour(1), expectedEndDate: hour(5), distance: 100 } })).body.data;
  const a = await login('a@sos.example');
  const b = await login('b@sos.example');
  const pt = (lat, lng, extra = {}) => ({ lat, lng, speed: 10, heading: 90, accuracy: 12, timestamp: Date.now(), ...extra });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // the phone is the tracker only while the trip runs, and only for a vehicle whose device is a phone one
  assert.equal((await api('GET', '/driver-app/home', { token: a })).body.data.phoneTracking, true);
  assert.equal((await api('GET', '/driver-app/home', { token: b })).body.data.phoneTracking, false);
  assert.equal((await api('POST', '/driver-app/location', { token: a, body: { points: [pt(47.9, 106.9)] } })).body.reason, 'no_active_trip');
  assert.equal((await api('PUT', `/trips/${tA._id}/start`, { token: a })).status, 200);
  assert.equal((await api('PUT', `/trips/${tB._id}/start`, { token: b })).status, 200);
  await wait(2100);

  assert.equal((await api('POST', '/driver-app/location', { token: a, body: { points: [] } })).status, 400);
  const sent = await api('POST', '/driver-app/location', { token: a, body: { points: [pt(47.91, 106.91), pt(47.92, 106.92, { timestamp: Date.now() + 1000 }), pt(10, 10, { accuracy: 900, timestamp: Date.now() + 2000 })] } });
  assert.equal(sent.body.accepted, 2, 'the rough fix is dropped');
  assert.equal((await api('POST', '/driver-app/location', { token: a, body: { points: [pt(47.93, 106.93)] } })).status, 429, 'not faster than every 2 s');
  const live = (await api('GET', '/tracking/live', { token })).body.data.find((d) => d.vehicle?.registrationNumber === 'SOS 1');
  assert.ok(live && Math.abs(live.lat - 47.92) < 0.001, 'the phone position is the vehicle position');
  assert.equal(Math.round(live.speed), 36, 'm/s become km/h');
  assert.equal((await api('POST', '/driver-app/location', { token: b, body: { points: [pt(47.5, 107.5)] } })).body.reason, 'vehicle_has_tracker');
  assert.equal((await api('POST', '/driver-app/location', { token, body: { points: [pt(1, 1)] } })).status, 403, 'managers do not post phone positions');

  // SOS: stored, queued by e-mail to the administrator whatever the opt-ins, located, not doubled, cancellable
  assert.equal((await api('POST', '/driver-app/sos', { token, body: { kind: 'accident' } })).status, 403);
  const sos = await api('POST', '/driver-app/sos', { token: a, body: { kind: 'accident', note: 'Rolled over\nnear Darkhan', lat: 47.95, lng: 106.95 } });
  assert.equal(sos.status, 201, JSON.stringify(sos.body));
  assert.equal(sos.body.data.located, true);
  assert.equal((await api('POST', '/driver-app/sos', { token: a, body: { kind: 'accident' } })).body.duplicate, true, 'a second press does not alarm again');

  const notifs = (await api('GET', '/notifications', { token })).body.data.filter((n) => n.type === 'sos');
  assert.equal(notifs.length, 1);
  assert.match(notifs[0].message, /Phone Driver \(SOS 1\)/);
  assert.match(notifs[0].message, /Rolled over near Darkhan/);
  assert.equal(notifs[0].params.lat, 47.95);
  assert.equal((await api('GET', '/notifications/sos', { token })).body.data.length, 1, 'the banner shows it');

  const log = (await api('GET', '/delivery/log', { token })).body;
  const rows = (log.data || log.deliveries || []).filter((d) => d.type === 'sos');
  assert.ok(rows.some((d) => d.channel === 'email' && d.status === 'queued' && /^bo\*+@sos\.example$/.test(d.to)), JSON.stringify(rows));
  assert.ok(rows.some((d) => d.channel === 'sms'), 'SMS is tried too (skipped here: the boss has no phone number)');

  // a driver cannot cancel another driver's SOS; the owner can, once
  assert.equal((await api('POST', '/driver-app/sos/cancel', { token: b, body: { id: notifs[0]._id } })).status, 404);
  assert.equal((await api('POST', '/driver-app/sos/cancel', { token: a, body: { id: notifs[0]._id } })).status, 200);
  assert.equal((await api('POST', '/driver-app/sos/cancel', { token: a, body: { id: notifs[0]._id } })).body.duplicate, true);
  assert.equal((await api('GET', '/notifications/sos', { token })).body.data.length, 0, 'a cancelled SOS leaves the banner');
  // after a cancel a new SOS is a new alarm
  const again = await api('POST', '/driver-app/sos', { token: a, body: { kind: 'bogus-kind' } });
  assert.equal(again.status, 201);
  assert.notEqual(again.body.data._id, notifs[0]._id);
});
