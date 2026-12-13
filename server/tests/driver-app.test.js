import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 3700 + Math.floor(Math.random() * 90);
const TCP_PORT = 7000 + Math.floor(Math.random() * 90);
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
