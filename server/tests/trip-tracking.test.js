import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeAvlPacket, encodeLogin } from '../gps/protocols/teltonika.js';
import { areaOf } from '../gps/tripAreas.js';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 9300 + Math.floor(Math.random() * 90);
const TCP_PORT = 6300 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-trip-tracking-test-${process.pid}.json`);
const MIN = 60 * 1000;

let server;

// ---------------------------------------------------------------------------------------------
// Places of a trip (pure)
// ---------------------------------------------------------------------------------------------
test('a place is the trip’s geofence, else a circle around its map point, else nothing', () => {
  const fence = { _id: 'g1', name: 'Depot', shape: 'circle', center: { lat: 47.9, lng: 106.9 }, radiusM: 400 };
  const trip = { source: 'Ulaanbaatar', sourcePoint: { lat: 48.0, lng: 107.0 }, sourceGeofence: 'g1', destination: 'Darkhan', destinationPoint: { lat: 49.0, lng: 106.0 } };

  const withFence = areaOf(trip, 'source', [fence], 300);
  assert.equal(withFence.label, 'Depot');
  assert.equal(withFence.inside(47.9, 106.9), true);
  assert.equal(withFence.inside(48.0, 107.0), false, 'the geofence wins over the map point');

  const circle = areaOf(trip, 'destination', [fence], 300);
  assert.equal(circle.label, 'Darkhan');
  assert.equal(circle.inside(49.0, 106.0), true);
  assert.equal(circle.inside(49.0 + 0.002, 106.0), true, '222 m away, inside a 300 m circle');
  assert.equal(circle.inside(49.0 + 0.004, 106.0), false, '444 m away');
  assert.equal(areaOf(trip, 'destination', [fence], 600).inside(49.0 + 0.004, 106.0), true, 'the organization sets the radius');

  // a geofence that is gone (or switched off) falls back to the point; no point at all: no place
  assert.equal(areaOf(trip, 'source', [], 300).label, 'Ulaanbaatar');
  assert.equal(areaOf({ source: 'A', sourceGeofence: 'gone' }, 'source', [], 300), null);
  assert.equal(areaOf({ destination: 'B' }, 'destination', [], 300), null);
  assert.equal(areaOf({ destination: 'B', destinationPoint: { lat: 'x', lng: 1 } }, 'destination', [], 300), null);
});

// ---------------------------------------------------------------------------------------------
// API + tracker
// ---------------------------------------------------------------------------------------------
async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json() };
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

before(async () => {
  fs.rmSync(DATA_FILE, { force: true });
  server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(HTTP_PORT), HOST: '127.0.0.1',
      GPS_TCP_PORT: String(TCP_PORT), GT06_TCP_PORT: '0', GPS_TCP_HOST: '127.0.0.1', JWT_SECRET: 'test-secret',
      RATE_LIMIT_DISABLED: 'true', REQUIRE_EMAIL_VERIFICATION: 'false', FLEETNOVA_DATA_FILE: DATA_FILE, ...dbEnv()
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

let imeiCounter = 0;
const nextImei = () => `35630704288${String(1000 + imeiCounter++)}`;

test('trips start when the vehicle leaves the source and complete when it reaches the destination', async () => {
  const reg = await api('POST', '/auth/register', { body: { organizationName: 'Tracking Co', name: 'Admin', email: 'admin@tracking.example', password: 'password123' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const { token } = reg.body.data;
  const get = async (route) => (await api('GET', route, { token })).body.data;

  const vehicle = (await api('POST', '/vehicles', { token, body: { registrationNumber: 'TRK 1', vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel', currentMileage: 1000 } })).body.data;
  const vehicle2 = (await api('POST', '/vehicles', { token, body: { registrationNumber: 'TRK 2', vehicleType: 'Truck', brand: 'T', model: 'T1', fuelType: 'Diesel' } })).body.data;
  const mkDriver = async (n) => {
    const res = await api('POST', '/drivers', { token, body: { name: `Driver ${n}`, email: `d${n}@tracking.example`, phone: `9922${n}${n}${n}${n}`, licenseNumber: `LIC-T${n}`, licenseExpiry: '2030-01-01' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const driver = await mkDriver(1);
  const driver2 = await mkDriver(2);
  const imei = nextImei();
  const imei2 = nextImei();
  await api('POST', '/devices', { token, body: { name: 'T1', imei, vehicle: vehicle._id } });
  await api('POST', '/devices', { token, body: { name: 'T2', imei: imei2, vehicle: vehicle2._id } });

  // places: the source is a point on the map (organization radius), the destination is a geofence
  const SRC = { lat: 47.9, lng: 106.9 };
  const DST = { lat: 48.0, lng: 106.9 };
  const fence = await api('POST', '/geofences', { token, body: { name: 'Darkhan depot', shape: 'circle', center: DST, radiusM: 500 } });
  assert.equal(fence.status, 201, JSON.stringify(fence.body));
  const day = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const newTrip = (extra) => api('POST', '/trips', {
    token,
    body: { vehicleId: vehicle._id, driverId: driver._id, source: 'Ulaanbaatar depot', destination: 'Darkhan', sourcePoint: SRC, destinationPoint: DST,
      startDate: day(0), expectedEndDate: day(3), distance: 220, ...extra }
  });

  // validation of the new trip fields and of the setting
  assert.equal((await newTrip({ destinationGeofence: '000000000000000000000000' })).status, 404);
  assert.equal((await api('PUT', '/organization', { token, body: { settings: { autoTrip: { radiusM: 10 } } } })).status, 400);
  assert.equal((await api('PUT', '/organization', { token, body: { settings: { autoTrip: { radiusM: 6000 } } } })).status, 400);
  const fresh = await get('/organization');
  assert.deepEqual(fresh.settings.autoTrip, { enabled: false, radiusM: 300 }, 'off until the organization switches it on');

  const made = await newTrip({ destinationGeofence: fence.body.data._id });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const tripId = made.body.data._id;
  assert.equal(made.body.data.destinationGeofence, fence.body.data._id);
  assert.equal(made.body.data.autoTrack, true);

  const t = tracker();
  assert.equal(await t.login(imei), 1);
  let step = 0;
  const base = Date.now() - 40 * MIN;
  const at = (point, speed = 0) => ({ timestamp: new Date(base + step++ * 30000), lat: point.lat, lng: point.lng, speed, altitude: 0, heading: 0, satellites: 9, io: { 239: 1 } });
  const away = (km) => ({ lat: SRC.lat + km / 111, lng: SRC.lng }); // km north of the source (0.009 degrees = 1 km)
  const send = async (...records) => { assert.equal(await t.send(records), records.length); };
  const status = async () => (await get(`/trips/${tripId}`));

  // 1. switched off: nothing happens, however the vehicle moves
  await send(at(SRC), at(SRC), at(away(2), 60), at(away(3), 60), at(away(4), 60));
  assert.equal((await status()).status, 'Scheduled');
  assert.equal((await status()).sourceSeen, false, 'nothing is even noted while it is off');

  // 2. on: the vehicle must first be seen at the source, then two reports outside start the trip
  const on = await api('PUT', '/organization', { token, body: { settings: { autoTrip: { enabled: true, radiusM: 300 } } } });
  assert.deepEqual(on.body.data.settings.autoTrip, { enabled: true, radiusM: 300 });
  await send(at(away(4), 60)); // already far away and never seen at the source: no start
  assert.equal((await status()).status, 'Scheduled');
  await send(at(SRC)); // back at the source
  assert.equal((await status()).sourceSeen, true);
  await send(at(away(0.1))); // 100 m: still inside the 300 m circle
  assert.equal((await status()).status, 'Scheduled');
  await send(at(away(1), 50)); // one report outside is not enough (GPS jitter)
  assert.equal((await status()).status, 'Scheduled');
  await send(at(away(2), 60)); // the second one starts the trip
  const started = await status();
  assert.equal(started.status, 'In Progress');
  assert.equal(started.autoStarted, true);
  assert.ok(started.actualStartDate, 'the real departure time is recorded');
  assert.equal((await get(`/vehicles/${vehicle._id}`)).status, 'On Trip');
  assert.equal((await get(`/drivers/${driver._id}`)).status, 'On Trip');
  const notes = await get('/notifications?limit=20');
  const startedNote = notes.find((n) => n.type === 'trip_started');
  assert.ok(startedNote, 'a notification was raised');
  assert.equal(startedNote.titleKey, 'Trip started automatically');
  assert.equal(startedNote.params.place, 'Ulaanbaatar depot');

  // 3. on the way: nothing changes; entering the destination needs two reports and the trip to have gone a minute
  await send(at(away(5), 60), at(away(9), 60));
  assert.equal((await status()).status, 'In Progress');
  const nearDst = { lat: DST.lat - 0.002, lng: DST.lng }; // 222 m from the centre of a 500 m geofence
  await send(at(nearDst, 20));
  assert.equal((await status()).status, 'In Progress', 'one report inside is not an arrival');
  await send(at({ lat: DST.lat - 0.02, lng: DST.lng }, 40)); // passing by outside: the count starts again
  await send(at(nearDst, 10));
  assert.equal((await status()).status, 'In Progress');
  const lastArrival = at(DST, 0);
  await send(lastArrival);
  const done = await status();
  assert.equal(done.status, 'Completed');
  assert.equal(done.autoCompleted, true);
  assert.equal(new Date(done.actualEndDate).getTime(), lastArrival.timestamp.getTime(), 'the arrival time is the report’s, not the clock');
  const vAfter = await get(`/vehicles/${vehicle._id}`);
  assert.equal(vAfter.status, 'Available');
  assert.equal(vAfter.currentMileage, 1220, 'the distance is added like on a manual completion');
  assert.equal((await get(`/drivers/${driver._id}`)).status, 'Available');
  assert.ok((await get('/notifications?limit=20')).some((n) => n.type === 'trip_completed' && n.titleKey === 'Trip completed automatically'));

  // 4. further reports do nothing to a finished trip
  await send(at(DST), at(DST), at(away(3), 50), at(away(3), 50));
  assert.equal((await status()).status, 'Completed');
  t.close();

  // 5. a trip that people run themselves is left alone, and the buttons still work as before
  const manual = await api('POST', '/trips', {
    token,
    body: { vehicleId: vehicle2._id, driverId: driver2._id, source: 'A', destination: 'B', sourcePoint: SRC, destinationPoint: DST, autoTrack: false,
      startDate: day(0), expectedEndDate: day(3), distance: 100 }
  });
  assert.equal(manual.status, 201, JSON.stringify(manual.body));
  assert.equal(manual.body.data.autoTrack, false);
  const t2 = tracker();
  assert.equal(await t2.login(imei2), 1);
  const b2 = Date.now() - 20 * MIN;
  const pts = [SRC, SRC, away(2), away(3), DST, DST].map((p, i) => ({ timestamp: new Date(b2 + i * 30000), lat: p.lat, lng: p.lng, speed: 40, altitude: 0, heading: 0, satellites: 9, io: { 239: 1 } }));
  assert.equal(await t2.send(pts), pts.length);
  assert.equal((await get(`/trips/${manual.body.data._id}`)).status, 'Scheduled');
  assert.equal((await api('PUT', `/trips/${manual.body.data._id}/start`, { token })).status, 200);
  assert.equal((await get(`/trips/${manual.body.data._id}`)).actualStartDate !== null, true, 'a manual start records the time too');
  assert.equal((await get(`/trips/${manual.body.data._id}`)).autoStarted, false);
  assert.equal((await api('PUT', `/trips/${manual.body.data._id}/complete`, { token, body: {} })).status, 200);
  assert.equal((await get(`/trips/${manual.body.data._id}`)).autoCompleted, false);

  // the system's own tracking fields cannot be written from outside
  const edit = await api('PUT', `/trips/${manual.body.data._id}`, { token, body: { notes: 'edited', sourceSeen: true, autoStarted: true, autoCompleted: true } });
  assert.equal(edit.status, 200);
  const edited = await get(`/trips/${manual.body.data._id}`);
  assert.equal(edited.notes, 'edited');
  assert.equal(edited.autoStarted, false);
  assert.equal(edited.sourceSeen, false);
  t2.close();
});
