import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { dbEnv } from './dbEnv.js';
import { parseUtc, toRecord } from '../gps/gpsgateSync.js';

const HTTP_PORT = 4600 + Math.floor(Math.random() * 90);
const MOCK_PORT = 4700 + Math.floor(Math.random() * 90);
const TCP_PORT = 4800 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${HTTP_PORT}/api`;
const DATA_FILE = path.join(os.tmpdir(), `fleetnova-gpsgate-test-${process.pid}.json`);
const ADMIN = { email: 'owner@example.com', password: 'owner-password-1' };

let server;
let mock;
let token;
let logins = 0;
let validToken = '';

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const truck = { id: 11, name: '12-34 УБА', username: 'truck', description: 'Howo 371', devices: [{ id: 1, imei: '356000000000011' }] };
const digger = { id: 12, name: 'Ковш-01', username: 'digger', devices: [{ id: 2, imei: '356000000000012' }] };
const office = { id: 13, name: 'admin', username: 'admin', devices: [] };
const statuses = [
  {
    id: 11, name: truck.name, utc: ago(20000), deviceActivity: ago(20000),
    position: { latitude: 47.9, longitude: 106.9, altitude: 1300 },
    velocity: { groundSpeed: 10, heading: 90 },
    variables: [{ name: 'FuelLevel', value: '210' }, { name: 'Ignition', value: 'True' }]
  },
  {
    // silent for two days: must not look online just because we read it now
    id: 12, name: digger.name, utc: ago(2 * 86400000), deviceActivity: ago(2 * 86400000),
    position: { latitude: 44.6, longitude: 110.1, altitude: 900 },
    velocity: { groundSpeed: 0, heading: 0 },
    variables: []
  },
  { id: 13, name: office.name, utc: '0001-01-01T00:00:00', position: { latitude: 0, longitude: 0 }, variables: [] }
];

async function api(route, options = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const live = async () => (await api('/tracking/live')).body.data;

before(async () => {
  fs.rmSync(DATA_FILE, { force: true });
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      const url = new URL(req.url, 'http://x');
      if (req.method === 'POST' && url.pathname === '/api/applications/34/tokens') {
        const body = JSON.parse(raw);
        if (body.username !== 'reader' || body.password !== 'reader-pass') { res.statusCode = 401; return res.end('{}'); }
        logins += 1;
        validToken = `token-${logins}`;
        return res.end(JSON.stringify({ token: validToken }));
      }
      if (req.headers.authorization !== validToken) { res.statusCode = 401; return res.end('{}'); }
      if (url.pathname === '/api/applications/34/users') return res.end(JSON.stringify([truck, digger, office]));
      // two units per page, to exercise the paging
      if (url.pathname === '/api/applications/34/usersstatus') {
        const from = Number(url.searchParams.get('FromIndex') || 0);
        return res.end(JSON.stringify(statuses.slice(from, from + 2)));
      }
      res.statusCode = 404;
      return res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));

  server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      ...dbEnv(),
      GPSGATE_ENABLED: 'true',
      GPSGATE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}/api`,
      GPSGATE_APP_ID: '34',
      GPSGATE_USERNAME: 'reader',
      GPSGATE_PASSWORD: 'reader-pass',
      GPSGATE_POLL_SECONDS: '1',
      GPSGATE_SPEED_UNIT: 'ms',
      GPSGATE_FUEL_VARIABLE: '',
      GPSGATE_ORG_NAME: 'CLIX GPS',
      GPSGATE_ORG_ADMIN_EMAIL: ADMIN.email,
      GPSGATE_ORG_ADMIN_PASSWORD: ADMIN.password,
      SEED_DEMO_DATA: 'false',
      PORT: String(HTTP_PORT),
      HOST: '127.0.0.1',
      FLEETNOVA_DATA_FILE: DATA_FILE,
      GPS_TCP_PORT: String(TCP_PORT),
      GPS_TCP_HOST: '127.0.0.1',
      GT06_TCP_PORT: '0',
      DISABLE_HMR: 'true',
      RATE_LIMIT_DISABLED: 'true'
    },
    stdio: process.env.TEST_SERVER_LOG ? 'inherit' : 'ignore'
  });

  await until(async () => (await fetch(`${BASE}/health`)).ok, 60000);
  token = await until(async () => (await api('/auth/login', { method: 'POST', body: ADMIN })).body.token
    || (await api('/auth/login', { method: 'POST', body: ADMIN })).body.data?.token);
  await until(async () => (await live()).length === 2);
});

after(() => {
  server?.kill();
  mock?.close();
  fs.rmSync(DATA_FILE, { force: true });
});

test('GpsGate times are read as UTC and "never" is no time', () => {
  assert.equal(parseUtc('2026-01-02T03:04:05').toISOString(), '2026-01-02T03:04:05.000Z');
  assert.equal(parseUtc('0001-01-01T00:00:00'), null);
});

test('the speed unit is configurable', () => {
  const status = { utc: ago(1000), position: { latitude: 47, longitude: 106 }, velocity: { groundSpeed: 10 } };
  assert.equal(Math.round(toRecord(status, {}).speed), 36);
  assert.equal(toRecord(status, { GPSGATE_SPEED_UNIT: 'kmh' }).speed, 10);
});

test('tracked units become vehicles with trackers; accounts without a tracker and demo data do not', async () => {
  const vehicles = (await api('/vehicles?limit=50')).body.data;
  assert.deepEqual(vehicles.map((v) => v.registrationNumber).sort(), ['12-34 УБА', 'КОВШ-01']);
  const devices = (await api('/devices')).body.data;
  assert.equal(devices.length, 2);
  assert.ok(devices.every((d) => d.protocol === 'gpsgate' && d.commandsSupported === false));
});

test('position, speed, ignition, tank sensor and online state', async () => {
  const data = await live();
  const t = data.find((d) => d.name === truck.name);
  assert.equal(t.lat, 47.9);
  assert.equal(t.speed, 36);
  assert.equal(t.ignition, true);
  assert.equal(t.online, true);
  assert.equal(t.sensors[0].value, 210);
  assert.equal(data.find((d) => d.name === digger.name).online, false);
});

test('a new position is added once, and an expired token is renewed', async () => {
  const id = (await live()).find((d) => d.name === truck.name).deviceId;
  const history = async () => (await api(`/tracking/history?deviceId=${id}`)).body;
  validToken = 'expired';
  statuses[0] = { ...statuses[0], utc: ago(1000), deviceActivity: ago(1000), position: { latitude: 47.95, longitude: 106.9 } };
  await until(async () => (await live()).find((d) => d.deviceId === id).lat === 47.95);
  assert.ok(logins >= 2);
  // further passes with the same position store nothing new
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(JSON.stringify(await history()).match(/47\.95/g).length, 1);
});

// Teltonika login: the server answers 01 (accepted) or 00
const trackerLogin = (imei) => new Promise((resolve, reject) => {
  const socket = net.connect(TCP_PORT, '127.0.0.1', () => {
    const head = Buffer.alloc(2);
    head.writeUInt16BE(imei.length);
    socket.write(Buffer.concat([head, Buffer.from(imei)]));
  });
  socket.once('data', (data) => { socket.destroy(); resolve(data[0]); });
  socket.once('error', reject);
});

test('a device can be switched to a direct connection and back; GpsGate no longer feeds it meanwhile', async () => {
  const find = async () => (await api('/devices')).body.data.find((d) => d.name === truck.name);
  const put = async (body) => api(`/devices/${(await find())._id}`, { method: 'PUT', body });
  const imei = truck.devices[0].imei;
  const before = await find();
  assert.equal(before.gpsgate, true);
  assert.equal(await trackerLogin(imei), 0);

  assert.equal((await put({ protocol: 'nonsense' })).status, 400);
  const res = await put({ protocol: 'teltonika' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.protocol, 'teltonika');
  assert.equal(res.body.data._id, before._id);
  assert.equal(res.body.data.vehicle._id, before.vehicle._id);
  assert.equal(await trackerLogin(imei), 1);

  // several passes later: no position from GpsGate, no duplicate
  statuses[0] = { ...statuses[0], utc: ago(500), deviceActivity: ago(500), position: { latitude: 47.99, longitude: 106.9 } };
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await find()).lastPosition.lat, 47.95);
  assert.equal((await api('/devices')).body.data.length, 2);

  assert.equal((await put({ protocol: 'gpsgate' })).status, 200);
  await until(async () => (await find()).lastPosition.lat === 47.99);
});

test('only an imported device can be read from GpsGate', async () => {
  const created = await api('/devices', { method: 'POST', body: { name: 'Direct', imei: '356000000000099', protocol: 'teltonika' } });
  assert.equal(created.status, 201);
  const url = `/devices/${created.body.data._id}`;
  assert.equal((await api(url, { method: 'PUT', body: { protocol: 'gpsgate' } })).status, 400);
  const phone = await api(url, { method: 'PUT', body: { protocol: 'osmand' } });
  assert.ok(phone.body.data.secret);
  assert.equal((await api(url, { method: 'PUT', body: { name: 'Direct 2' } })).body.data.protocol, 'osmand');
});
