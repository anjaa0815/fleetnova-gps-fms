import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeAvlPacket, encodeLogin } from '../gps/protocols/teltonika.js';
import { applySensor, readSensors, validateSensors } from '../gps/sensors.js';
import { stepFuelAlert, initialFuelState } from '../gps/fuelAlert.js';
import { dbEnv } from './dbEnv.js';

const HTTP_PORT = 3500 + Math.floor(Math.random() * 90);
const TCP_PORT = 6500 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-sensors-test-${process.pid}.json`);
let server;

async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, body: parsed };
}

before(async () => {
  fs.rmSync(DATA_FILE, { force: true });
  server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(HTTP_PORT), HOST: '127.0.0.1',
      GPS_TCP_PORT: String(TCP_PORT), GT06_TCP_PORT: '0', GPS_TCP_HOST: '127.0.0.1',
      JWT_SECRET: 'test-secret', RATE_LIMIT_DISABLED: 'true', REQUIRE_EMAIL_VERIFICATION: 'false',
      FLEETNOVA_DATA_FILE: DATA_FILE, ...dbEnv(),
      ADMIN_EMAIL: 'platform@sensors.example', ADMIN_PASSWORD: 'platform-pass-1'
    },
    stdio: 'ignore'
  });
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not start');
});

after(() => {
  server?.kill();
  fs.rmSync(DATA_FILE, { force: true });
});

// connects, logs in and sends one packet
function sendPacket(imei, records) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(TCP_PORT, '127.0.0.1');
    const chunks = [];
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('no reply')); }, 5000);
    let step = 0;
    socket.on('data', (d) => {
      chunks.push(d);
      const have = Buffer.concat(chunks);
      if (step === 0 && have.length >= 1) {
        step = 1; chunks.length = 0;
        assert.equal(have[0], 1);
        socket.write(encodeAvlPacket(records));
      } else if (step === 1 && have.length >= 4) {
        clearTimeout(timer); socket.destroy(); resolve(have.readUInt32BE(0));
      }
    });
    socket.on('error', reject);
    socket.write(encodeLogin(imei));
  });
}

test('sensor maths: multiplier / offset and calibration table', () => {
  assert.equal(applySensor({ multiplier: 0.02, offset: -5 }, 2500), 45);
  assert.equal(applySensor({}, 7), 7);
  // 500 mV = empty, 4500 mV = 200 l, 2500 mV in the middle = 100 l (the table can be curved)
  const tank = { points: [{ raw: 500, value: 0 }, { raw: 2500, value: 60 }, { raw: 4500, value: 200 }] };
  assert.equal(applySensor(tank, 1500), 30);
  assert.equal(applySensor(tank, 3500), 130);
  assert.equal(applySensor(tank, 100), 0); // below the table: stays at empty
  assert.equal(applySensor(tank, 9999), 200); // above: stays at full
  assert.equal(applySensor({}, 'deadbeef'), null); // non-numeric IO
  // valid range: 1.00-4.94 V -> 0-64 l, anything outside is a sensor fault (no value)
  const bongo = { validMin: 1000, validMax: 4940, points: [{ raw: 1000, value: 0 }, { raw: 4940, value: 64 }] };
  assert.equal(applySensor(bongo, 500), null);
  assert.equal(applySensor(bongo, 5200), null);
  assert.equal(applySensor(bongo, 1000), 0);
  assert.equal(applySensor(bongo, 4940), 64);
  assert.equal(Math.round(applySensor(bongo, 2970) * 100) / 100, 32);
  assert.equal(validateSensors([{ ioId: 9, name: 'a', validMin: 5, validMax: 5 }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: 'a', validMin: 'x' }]).ok, false);
  assert.deepEqual(validateSensors([{ ioId: 9, name: 'a', validMin: '1000', validMax: '' }]).sensors[0].validMin, 1000);
  assert.deepEqual(readSensors([{ ioId: 9, name: 'Fuel', unit: 'l', kind: 'fuel', ...tank }], { 9: 1500 }), [
    { ioId: 9, name: 'Fuel', unit: 'l', kind: 'fuel', raw: 1500, value: 30 }
  ]);
  assert.deepEqual(readSensors([{ ioId: 9, name: 'Fuel' }], {}), [{ ioId: 9, name: 'Fuel', unit: '', kind: 'value', raw: null, value: null }]);

  assert.equal(validateSensors([{ ioId: 0, name: 'x' }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: 'a' }, { ioId: 9, name: 'b' }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: '' }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: 'a', points: [{ raw: 1, value: 1 }] }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: 'a', points: [{ raw: 1, value: 1 }, { raw: 1, value: 2 }] }]).ok, false);
  assert.equal(validateSensors([{ ioId: 9, name: 'a', kind: 'bad' }]).ok, false);
  const ok = validateSensors([{ ioId: 9, name: ' Fuel ', unit: 'l', kind: 'fuel', points: [{ raw: 5, value: 5 }, { raw: 1, value: 0 }] }]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.sensors[0].points, [{ raw: 1, value: 0 }, { raw: 5, value: 5 }]); // sorted
  assert.equal(ok.sensors[0].name, 'Fuel');
});

test('tracker IO data: raw view, sensor setup, live values, history and tenant isolation', async () => {
  const reg = async (org) => (await api('POST', '/auth/register', { body: { organizationName: org, name: `${org} admin`, email: `${org.toLowerCase().replace(/\s/g, '')}@sensors.example`, password: 'password123' } })).body.data;
  const a = await reg('Sensor A');
  const b = await reg('Sensor B');
  const imei = '356307042441997';
  const dev = await api('POST', '/devices', { token: a.token, body: { name: 'Fuel truck', imei } });
  assert.equal(dev.status, 201, JSON.stringify(dev.body));
  const id = dev.body.data._id;

  // nothing reported yet
  let data = await api('GET', `/devices/${id}/data`, { token: a.token });
  assert.equal(data.status, 200);
  assert.deepEqual(data.body.data.elements, []);

  const now = Date.now();
  const rec = (offset, mv) => ({
    timestamp: new Date(now - 600000 + offset * 1000), lat: 47.9, lng: 106.9, altitude: 1300, heading: 0, satellites: 9, speed: 0,
    io: { 239: 1, 9: mv, 66: 12400, 21: 4 }
  });
  assert.equal(await sendPacket(imei, [rec(0, 1500), rec(60, 2500), rec(120, 3500)]), 3);

  // raw elements: numeric, sorted, with well-known names
  data = await api('GET', `/devices/${id}/data`, { token: a.token });
  const els = data.body.data.elements;
  assert.deepEqual(els.map((e) => e.ioId), [9, 21, 66, 239]);
  assert.equal(els.find((e) => e.ioId === 9).raw, 3500);
  assert.equal(els.find((e) => e.ioId === 9).name, 'Analog input 1');
  assert.equal(els.find((e) => e.ioId === 66).unit, 'mV');
  assert.deepEqual(data.body.data.sensorValues, []);

  // set up a fuel sensor on AIN1 with a calibration table
  const tank = { ioId: 9, name: 'Fuel level', unit: 'l', kind: 'fuel', points: [{ raw: 500, value: 0 }, { raw: 4500, value: 200 }] };
  assert.equal((await api('PUT', `/devices/${id}`, { token: a.token, body: { sensors: [{ ioId: 9, name: '' }] } })).status, 400);
  const saved = await api('PUT', `/devices/${id}`, { token: a.token, body: { sensors: [tank] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.sensors[0].name, 'Fuel level');
  assert.equal(saved.body.data.sensorValues[0].value, 150); // 3500 mV on a 500-4500 mV / 0-200 l table

  // live view carries the converted value
  const live = await api('GET', '/tracking/live', { token: a.token });
  assert.equal(live.body.data[0].sensors[0].value, 150);

  // history of the sensor, oldest first
  data = await api('GET', `/devices/${id}/data`, { token: a.token });
  assert.deepEqual(data.body.data.history.map((h) => h.values[0]), [50, 100, 150]);

  // other organizations see nothing
  assert.equal((await api('GET', `/devices/${id}/data`, { token: b.token })).status, 404);
  assert.equal((await api('PUT', `/devices/${id}`, { token: b.token, body: { sensors: [tank] } })).status, 404);
});

test('fuel level report: start/end, refuelling, drain and consumption from the tank sensor', async () => {
  const reg = (await api('POST', '/auth/register', { body: { organizationName: 'Fuel Rep', name: 'Fuel admin', email: 'fuelrep@sensors.example', password: 'password123' } })).body.data;
  const veh = await api('POST', '/vehicles', { token: reg.token, body: { registrationNumber: 'FUEL 1', vehicleType: 'Truck', brand: 'T', model: '1', fuelType: 'Diesel' } });
  const imei = '356307042441888';
  const dev = await api('POST', '/devices', { token: reg.token, body: { name: 'Tank', imei, vehicle: veh.body.data._id } });
  assert.equal(dev.status, 201, JSON.stringify(dev.body));
  // 500 mV = empty, 4500 mV = 100 l -> 40 mV per litre; events are changes of at least 10% of the tank (10 l)
  const tank = { ioId: 9, name: 'Tank', unit: 'l', kind: 'fuel', points: [{ raw: 500, value: 0 }, { raw: 4500, value: 100 }] };
  assert.equal((await api('PUT', `/devices/${dev.body.data._id}`, { token: reg.token, body: { sensors: [tank] } })).status, 200);

  // one report a minute: stand 50 l -> drive (50 -> 45 l, sloshing) -> refuel 45 -> 85 l -> drive 85 -> 75 -> stand and lose 75 -> 60 l
  const start = Date.now() - 70 * 60000;
  const levels = [];
  const plan = [
    [6, 'still', 50, 50], [10, 'move', 50, 45],
    [4, 'still', 45, 45], [6, 'still', 45, 85], [4, 'still', 85, 85], // refuelling: standing before, during and after
    [12, 'move', 85, 75],
    [4, 'still', 75, 75], [4, 'still', 75, 60], [4, 'still', 60, 60]
  ];
  plan.forEach(([n, mode, from, to]) => {
    for (let i = 0; i < n; i += 1) levels.push({ mode, litres: from + ((to - from) * (i + 1)) / n });
  });
  let lat = 47.9;
  const records = levels.map((l, i) => {
    if (l.mode === 'move') lat += 0.006;
    const slosh = l.mode === 'move' && i % 3 === 0 ? 3 : 0; // a tank sloshes while driving
    return {
      timestamp: new Date(start + i * 60000), lat, lng: 106.9, altitude: 1300, heading: 0, satellites: 9,
      speed: l.mode === 'move' ? 40 : 0, io: { 239: 1, 9: Math.round(500 + (l.litres + slosh) * 40) }
    };
  });
  assert.equal(await sendPacket(imei, records), records.length);

  const rep = await api('GET', `/reports/gps?vehicleId=${veh.body.data._id}`, { token: reg.token });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  const fl = rep.body.data.fuelLevel;
  assert.ok(fl, 'fuel level analysis is returned for the vehicle');
  const near = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: ${a} vs ${b}`);
  near(fl.startL, 50, 3, 'start');
  near(fl.endL, 60, 3, 'end');
  near(fl.refuelL, 40, 5, 'refuelled');
  assert.equal(fl.refuelCount, 1);
  near(fl.drainL, 15, 4, 'drained');
  assert.equal(fl.drainCount, 1);
  near(fl.consumedL, 15, 6, 'consumed'); // 50 + 40 - 60 - 15
  assert.deepEqual(fl.events.map((e) => e.type), ['refuel', 'drain']);
  assert.equal(fl.thresholdL, 10);
  assert.ok(fl.series.length > 10 && fl.series.length <= 240);

  const vrow = rep.body.data.vehicles[0];
  assert.equal(vrow.fuelSensor.refuelCount, 1);
  assert.equal(vrow.fuelLevel, undefined); // the list row stays light
  assert.ok(vrow.sensorLPer100 > 0);
  assert.equal(rep.body.data.summary.sensorVehicles, 1);
  near(rep.body.data.summary.sensorDrainL, 15, 4, 'summary drain');

  // fleet report (no vehicle filter) has no series, and the CSV carries the sensor columns
  const fleet = await api('GET', '/reports/gps', { token: reg.token });
  assert.equal(fleet.body.data.fuelLevel, undefined);
  const csv = await fetch(`${BASE}/reports/gps.csv?type=vehicles`, { headers: { Authorization: `Bearer ${reg.token}` } });
  assert.match(await csv.text(), /литр\/100 км/); // sensor columns, in the user's language
});

test('fuel drain alert: only a drop while standing counts, once, and refuelling or driving do not', () => {
  const sensor = { ioId: 9, name: 'Tank', unit: 'l', kind: 'fuel', points: [{ raw: 500, value: 0 }, { raw: 4500, value: 100 }] };
  const run = (steps) => {
    let state = initialFuelState();
    const events = [];
    steps.forEach(([litres, speed], i) => {
      const step = stepFuelAlert(state, sensor, { timestamp: new Date(1_700_000_000_000 + i * 30000), speed, io: { 9: 500 + litres * 40 } });
      state = step.state;
      if (step.event) events.push(step.event);
    });
    return events;
  };
  const flat = (litres, n, speed = 0) => Array.from({ length: n }, () => [litres, speed]);
  const ramp = (from, to, n, speed = 0) => Array.from({ length: n }, (_, i) => [from + ((to - from) * (i + 1)) / n, speed]);

  const theft = run([...flat(60, 8), ...ramp(60, 40, 10), ...flat(40, 6)]);
  assert.equal(theft.length, 1, 'one alert for one drain');
  assert.ok(theft[0].liters >= 17 && theft[0].liters <= 21, `the whole amount is reported once the level settles: ${theft[0].liters}`);
  assert.equal(run([...flat(60, 8), ...ramp(60, 40, 10), ...flat(40, 1), [40, 40]]).length, 1, 'driving off mid-drain still reports it');
  assert.equal(run([...flat(60, 8), ...ramp(60, 85, 10), ...flat(85, 6)]).length, 0, 'refuelling is not theft');
  assert.equal(run([...flat(60, 8, 40), ...ramp(60, 40, 10, 40), ...flat(40, 6, 40)]).length, 0, 'burning fuel while driving is not theft');
  assert.equal(run([...flat(60, 8), ...ramp(60, 56, 10), ...flat(56, 6)]).length, 0, 'a small drop is below the threshold');
  assert.equal(run([...flat(60, 8), ...ramp(60, 20, 10), ...flat(20, 6)]).length >= 1, true, 'a large drain is reported');
});

test('fuel drain alert: a notification is created from live tracker data', async () => {
  const reg = (await api('POST', '/auth/register', { body: { organizationName: 'Fuel Theft', name: 'Theft admin', email: 'theft@sensors.example', password: 'password123' } })).body.data;
  const veh = await api('POST', '/vehicles', { token: reg.token, body: { registrationNumber: 'THEFT 1', vehicleType: 'Truck', brand: 'T', model: '1', fuelType: 'Diesel' } });
  const imei = '356307042442003';
  const dev = await api('POST', '/devices', { token: reg.token, body: { name: 'Tank', imei, vehicle: veh.body.data._id } });
  assert.equal(veh.status, 201, JSON.stringify(veh.body));
  assert.equal(dev.status, 201, JSON.stringify(dev.body));
  const tank = { ioId: 9, name: 'Tank', unit: 'l', kind: 'fuel', points: [{ raw: 500, value: 0 }, { raw: 4500, value: 100 }] };
  assert.equal((await api('PUT', `/devices/${dev.body.data._id}`, { token: reg.token, body: { sensors: [tank] } })).status, 200);

  // the last nine minutes, one report per 20 s: 8 reports at 60 l, then the level falls to 40 l while the vehicle stands
  const start = Date.now() - 9 * 60000;
  const litres = [...Array(8).fill(60), ...Array.from({ length: 10 }, (_, i) => 60 - ((i + 1) * 20) / 10), ...Array(6).fill(40)];
  const records = litres.map((l, i) => ({
    timestamp: new Date(start + i * 20000), lat: 47.9, lng: 106.9, altitude: 1300, heading: 0, satellites: 9, speed: 0,
    io: { 239: 1, 9: Math.round(500 + l * 40) }
  }));
  assert.equal(await sendPacket(imei, records), records.length);

  const list = (await api('GET', '/notifications', { token: reg.token })).body.data;
  const theft = list.filter((n) => n.type === 'fuel_drain');
  assert.equal(theft.length, 1, JSON.stringify(list.map((n) => n.type)));
  assert.match(theft[0].message, /THEFT 1/);
  assert.ok(theft[0].params.liters >= 10);
});

test('security: response headers and the per-address cap of tracker connections', async () => {
  const res = await fetch(`${BASE}/health`);
  assert.match(res.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('strict-transport-security'), null, 'HSTS only over HTTPS');
  const https = await fetch(`${BASE}/health`, { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(https.headers.get('strict-transport-security'), null, 'forwarded headers are not trusted without TRUST_PROXY');

  // 100 idle connections from one address are fine, the 101st is dropped at once
  const sockets = [];
  const open = () => new Promise((resolve) => {
    const s = net.connect(TCP_PORT, '127.0.0.1');
    sockets.push(s);
    s.once('connect', () => resolve(s));
    s.once('error', () => resolve(s));
  });
  for (let i = 0; i < 100; i += 1) await open();
  const extra = await open();
  const closed = await new Promise((resolve) => {
    if (extra.destroyed) return resolve(true);
    extra.once('close', () => resolve(true));
    setTimeout(() => resolve(false), 2000);
  });
  assert.equal(closed, true, 'connection over the per-address cap is dropped');
  sockets.forEach((s) => s.destroy());
});
