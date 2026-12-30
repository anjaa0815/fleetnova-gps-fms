import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 9200 + Math.floor(Math.random() * 90);
const TCP_PORT = 7100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-weighbridge-test-${process.pid}.json`);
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


test('weighbridge: empty / loaded / unloaded weights, net cargo, shortage, who may record', async () => {
  const { token } = (await api('POST', '/auth/register', { body: { organizationName: 'Scale LLC', name: 'Boss', email: 'boss@scale.example', password: 'password123' } })).body.data;
  const mkVehicle = async (plate) => (await api('POST', '/vehicles', { token, body: { registrationNumber: plate, vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const mkDriver = async (name, email, n) => (await api('POST', '/drivers', { token, body: { name, email, phone: `9922${n}`, licenseNumber: `LIC-W${n}`, licenseExpiry: '2030-01-01' } })).body.data;
  const hour = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const v1 = await mkVehicle('SCL 1'); const v2 = await mkVehicle('SCL 2');
  const d1 = await mkDriver('Weigh One', 'w1@scale.example', 1); const d2 = await mkDriver('Weigh Two', 'w2@scale.example', 2);
  const mkTrip = async (v, d) => (await api('POST', '/trips', { token, body: { vehicleId: v._id, driverId: d._id, source: 'UB', destination: 'Darkhan', startDate: hour(1), expectedEndDate: hour(5), distance: 100, cargoType: 'Coal' } })).body.data;
  const t1 = await mkTrip(v1, d1); const t2 = await mkTrip(v2, d2);
  await api('POST', '/auth/users', { token, body: { name: 'Weigh One', email: 'w1@scale.example', password: 'password123', role: 'driver' } });
  const one = (await api('POST', '/auth/login', { body: { email: 'w1@scale.example', password: 'password123' } })).body.data.token;
  const put = (t, stage, body, tok = token) => api('PUT', `/trips/${t._id}/weighing/${stage}`, { token: tok, body });

  // validation
  assert.equal((await put(t1, 'gross', { weightKg: 100 })).status, 400, 'unknown stage');
  for (const bad of [0, -5, 'abc', 300000, null]) assert.equal((await put(t1, 'empty', { weightKg: bad })).status, 400, `weight ${bad}`);
  assert.equal((await put(t1, 'empty', { weightKg: 8200, at: 'not a date' })).status, 400);

  // empty, then loaded: net cargo
  const empty = await put(t1, 'empty', { weightKg: 8200, place: 'Tuul scale', ticketNo: 'A-1001', at: '2026-01-05T08:00:00Z' });
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.data.summary.netKg, null, 'no net before the loaded weight');
  assert.equal(empty.body.data.weighings.empty.at, '2026-01-05T08:00:00.000Z', 'a manager enters the ticket time');
  assert.equal((await put(t1, 'loaded', { weightKg: 8000 })).status, 400, 'loaded must exceed empty');
  const loaded = await put(t1, 'loaded', { weightKg: 26450.5, place: 'Mine gate', ticketNo: 'A-1002' });
  assert.equal(loaded.body.data.summary.netKg, 18250.5);
  assert.equal(loaded.body.data.weighings.loaded.by, 'Boss');

  // at the destination
  assert.equal((await put(t1, 'unloaded', { weightKg: 27000 })).status, 400, 'after unloading it is lighter');
  const unloaded = await put(t1, 'unloaded', { weightKg: 8260.5, place: 'Darkhan scale' });
  assert.deepEqual(unloaded.body.data.summary, { netKg: 18250.5, receivedKg: 18190, shortageKg: 60.5, shortagePct: 0.33 });

  // stored on the trip, and not writable through the ordinary trip update
  const read = (await api('GET', `/trips/${t1._id}`, { token })).body.data;
  assert.equal(read.weighings.loaded.weightKg, 26450.5);
  await api('PUT', `/trips/${t1._id}`, { token, body: { notes: 'x', weighings: { empty: { weightKg: 1 } } } });
  assert.equal((await api('GET', `/trips/${t1._id}`, { token })).body.data.weighings.empty.weightKg, 8200, 'weighings only change through the weighing calls');

  // a driver: own trip only, server time, blocked after completion; managers delete
  assert.equal((await put(t2, 'empty', { weightKg: 7000 }, one)).status, 404, 'not the other driver\'s trip');
  const mine = await put(t1, 'empty', { weightKg: 8210, at: '2001-01-01T00:00:00Z' }, one);
  assert.equal(mine.status, 200);
  assert.ok(new Date(mine.body.data.weighings.empty.at).getFullYear() > 2020, 'the driver\'s time is the moment of pressing');
  assert.equal(mine.body.data.weighings.empty.by, 'Weigh One');
  assert.equal((await api('DELETE', `/trips/${t1._id}/weighing/empty`, { token: one })).status, 403);
  const t1b = (await api('GET', '/driver-app/home', { token: one })).body.data.upcomingTrips[0];
  assert.equal(t1b.weighingSummary.netKg, 18240.5, 'the driver\'s screen carries the figures');

  assert.equal((await api('PUT', `/trips/${t1._id}/start`, { token: one })).status, 200);
  assert.equal((await api('PUT', `/trips/${t1._id}/complete`, { token: one })).status, 200);
  assert.equal((await put(t1, 'unloaded', { weightKg: 8300 }, one)).status, 400, 'a finished trip is closed to the driver');
  assert.equal((await put(t1, 'unloaded', { weightKg: 8300 })).status, 200, 'but a manager can still correct it');

  const cleared = await api('DELETE', `/trips/${t1._id}/weighing/unloaded`, { token });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.summary.receivedKg, null);
  assert.equal((await api('DELETE', `/trips/${t1._id}/weighing/nope`, { token })).status, 400);

  // other organizations cannot touch it
  const other = (await api('POST', '/auth/register', { body: { organizationName: 'Other Scale', name: 'X', email: 'x@other-scale.example', password: 'password123' } })).body.data;
  assert.equal((await put(t1, 'empty', { weightKg: 5000 }, other.token)).status, 404);
});
