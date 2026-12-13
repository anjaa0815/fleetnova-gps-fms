import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeAvlPacket, encodeLogin } from '../gps/protocols/teltonika.js';
import { applySensor, readSensors, validateSensors } from '../gps/sensors.js';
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
  const imei = '356307042441999';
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
