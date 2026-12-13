import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeAvlPacket, encodeLogin } from '../gps/protocols/teltonika.js';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 3600 + Math.floor(Math.random() * 90);
const TCP_PORT = 6900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-tracking-link-test-${process.pid}.json`);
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

function sendPacket(imei, records) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(TCP_PORT, '127.0.0.1');
    const chunks = [];
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('no reply')); }, 5000);
    let step = 0;
    socket.on('data', (d) => {
      chunks.push(d);
      const have = Buffer.concat(chunks);
      if (step === 0 && have.length >= 1) { step = 1; chunks.length = 0; socket.write(encodeAvlPacket(records)); }
      else if (step === 1 && have.length >= 4) { clearTimeout(timer); socket.destroy(); resolve(have.readUInt32BE(0)); }
    });
    socket.on('error', reject);
    socket.write(encodeLogin(imei));
  });
}

const track = (token) => api('GET', `/public/track/${token}`);
const tokenOf = (url) => url.split('/track/')[1];

test('consignee tracking link: shows the vehicle only while the trip runs, nothing private, revocable', async () => {
  const reg = (await api('POST', '/auth/register', { body: { organizationName: 'Haul LLC', name: 'Admin', email: 'admin@haul.example', password: 'password123' } })).body.data;
  const other = (await api('POST', '/auth/register', { body: { organizationName: 'Other LLC', name: 'Admin', email: 'admin@other-haul.example', password: 'password123' } })).body.data;
  const { token } = reg;
  const vehicle = (await api('POST', '/vehicles', { token, body: { registrationNumber: 'HAUL 1', vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const driver = (await api('POST', '/drivers', { token, body: { name: 'Secret Driver', email: 'sd@haul.example', phone: '99001122', licenseNumber: 'LIC-H1', licenseExpiry: '2030-01-01' } })).body.data;
  const imei = '356307042881777';
  assert.equal((await api('POST', '/devices', { token, body: { name: 'H1', imei, vehicle: vehicle._id } })).status, 201);

  const DST = { lat: 48.0, lng: 106.9 };
  const day = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const trip = (await api('POST', '/trips', { token, body: { vehicleId: vehicle._id, driverId: driver._id, source: 'Ulaanbaatar', destination: 'Darkhan', sourcePoint: { lat: 47.9, lng: 106.9 }, destinationPoint: DST, startDate: day(0), expectedEndDate: day(3), distance: 220, tripExpense: 123456, notes: 'internal note', cargoType: 'Coal' } })).body.data;
  assert.equal(trip.trackingToken, undefined, 'no link until one is made');

  // nobody but an administrator / fleet manager makes links; contact details are validated
  assert.equal((await api('POST', `/trips/${trip._id}/tracking`, { token: other.token })).status, 404, 'another organization cannot touch this trip');
  assert.equal((await api('POST', `/trips/${trip._id}/tracking`, { token, body: { consigneeEmail: 'not an email' } })).status, 400);
  assert.equal((await api('POST', `/trips/${trip._id}/tracking`, { token, body: { consigneePhone: 'abc' } })).status, 400);
  const made = await api('POST', `/trips/${trip._id}/tracking`, { token, body: { consigneeName: 'Bat', consigneeEmail: 'Bat@Example.com', consigneePhone: '99112233' } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.data.enabled, true);
  assert.match(made.body.data.url, /\/track\/[A-Za-z0-9_-]{43}$/);
  assert.equal(made.body.data.consigneeEmail, 'bat@example.com');
  const link = tokenOf(made.body.data.url);
  // a second call keeps the same link; "renew" makes a new one
  assert.equal(tokenOf((await api('POST', `/trips/${trip._id}/tracking`, { token, body: {} })).body.data.url), link);

  // the trip is only scheduled: the page shows the plan, not where the vehicle is
  let view = await track(link);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.headers.get('cache-control'), 'no-store');
  assert.equal(view.body.data.status, 'Scheduled');
  assert.equal(view.body.data.position, null);
  assert.equal(view.body.data.vehicle.plate, 'HAUL 1');
  assert.equal(view.body.data.company.name, 'Haul LLC');
  const raw = JSON.stringify(view.body);
  for (const secret of ['Secret Driver', '99001122', '123456', 'internal note', 'LIC-H1', 'bat@example.com', '99112233', 'admin@haul.example', link]) {
    assert.ok(!raw.includes(secret), `the public page must not carry: ${secret}`);
  }

  // the trip runs and the tracker reports: position, trail and ETA appear
  assert.equal((await api('PUT', `/trips/${trip._id}/start`, { token })).status, 200);
  const now = Date.now();
  const records = Array.from({ length: 12 }, (_, i) => ({
    timestamp: new Date(now - (12 - i) * 20000), lat: 47.9 + i * 0.004, lng: 106.9, altitude: 1300, heading: 0, satellites: 9, speed: 60, io: { 239: 1 }
  }));
  assert.equal(await sendPacket(imei, records), 12);
  view = await track(link);
  assert.equal(view.body.data.status, 'In Progress');
  assert.ok(view.body.data.position && Math.abs(view.body.data.position.lat - (47.9 + 11 * 0.004)) < 1e-6, JSON.stringify(view.body.data.position));
  assert.equal(view.body.data.position.speed, 60);
  assert.ok(view.body.data.trail.length >= 10);
  assert.ok(view.body.data.remainingKm > 0 && view.body.data.etaMinutes > 0, `eta ${view.body.data.etaMinutes} remaining ${view.body.data.remainingKm}`);

  // wrong tokens answer the same way, whatever their shape
  assert.equal((await track('x'.repeat(43))).status, 404);
  assert.equal((await track('short')).status, 404);
  assert.equal((await api('GET', '/public/track/..%2F..%2Fusers')).status, 404);

  // sending: email and SMS are queued for the consignee; the log masks the addresses
  const sent = await api('POST', `/trips/${trip._id}/tracking/send`, { token, body: { channels: ['email', 'sms'] } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data.map((r) => r.status), ['queued', 'queued']);
  assert.equal((await api('POST', `/trips/${trip._id}/tracking/send`, { token, body: { channels: [] } })).status, 400);
  const log = (await api('GET', '/delivery/log', { token })).body.data;
  assert.ok(log.some((d) => d.type === 'tracking_link' && d.channel === 'sms'));

  // revoked: the old address dies at once; a new link is another address
  const revoked = await api('DELETE', `/trips/${trip._id}/tracking`, { token });
  assert.equal(revoked.body.data.enabled, false);
  assert.equal((await track(link)).status, 404);
  const renewed = tokenOf((await api('POST', `/trips/${trip._id}/tracking`, { token, body: {} })).body.data.url);
  assert.notEqual(renewed, link);
  assert.equal((await track(renewed)).status, 200);

  // people cannot write the token through the trip update
  await api('PUT', `/trips/${trip._id}`, { token, body: { trackingToken: 'a'.repeat(43), consigneeName: 'Hacker' } });
  const after = (await api('GET', `/trips/${trip._id}`, { token })).body.data;
  assert.equal(after.trackingToken, renewed);
  assert.equal(after.consigneeName, 'Bat');

  // delivered: still visible for a while, without the position; cancelled trips show nothing
  assert.equal((await api('PUT', `/trips/${trip._id}/complete`, { token, body: {} })).status, 200);
  const done = await track(renewed);
  assert.equal(done.status, 200);
  assert.equal(done.body.data.status, 'Completed');
  assert.equal(done.body.data.position, null);
});
