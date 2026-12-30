import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { simOf, simRows } from '../services/gpsgateSims.js';

const now = Date.parse('2026-12-30T04:00:00Z');
const users = [
  { id: 2, name: '10-10 УБВ', devices: [{ imei: '356000000000012', phoneNumber: '' }] },
  { id: 1, name: '2-34 <УБА> & Co', devices: [{ imei: '356000000000011', name: 'FMB920', phoneNumber: '97686771439' }] },
  { id: 3, name: 'admin', devices: [] }
];
const statuses = [
  { id: 1, utc: '2026-12-29T00:00:00', deviceActivity: '2026-12-30T03:58:00' },
  { id: 2, utc: '0001-01-01T00:00:00' }
];

test('the SIM number is found whatever the phone field is called', () => {
  assert.equal(simOf({ phoneNumber: '+976 8677-1439' }), '+976 8677-1439');
  assert.equal(simOf({ mobileNumber: 97686771439 }), '97686771439');
  assert.equal(simOf({ imei: '356000000000011', phoneNumber: '' }), '');
  assert.equal(simOf(undefined), '');
});

test('one row per tracker, with the last contact in Ulaanbaatar time', () => {
  assert.deepEqual(simRows(users, statuses, now), [
    ['1', '2-34 <УБА> & Co', '97686771439', '356000000000011', 'FMB920', '2026-12-30 11:58', 'Онлайн', ''],
    ['2', '10-10 УБВ', '', '356000000000012', '', '', 'Холбогдоогүй', '']
  ]);
});

test('the script writes the Excel file and only reads from GpsGate', async () => {
  const calls = [];
  const mock = http.createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    req.resume();
    const reply = {
      '/applications/77/tokens': { token: 't' },
      '/applications/77/users': users,
      '/applications/77/usersstatus': statuses,
      '/applications/77': { id: 77, name: 'Туршилт ХХК' }
    }[req.url.split('?')[0]];
    res.statusCode = reply ? 200 : 404;
    res.end(JSON.stringify(reply || {}));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gpsgate-sims-'));
  try {
    const stdout = await new Promise((resolve, reject) => {
      execFile(process.execPath, [path.resolve('scripts/gpsgate-sims.js'), '--app=77'], {
        cwd,
        env: { ...process.env, GPSGATE_BASE_URL: `http://127.0.0.1:${mock.address().port}`, GPSGATE_USERNAME: 'u', GPSGATE_PASSWORD: 'secret-pass' }
      }, (error, out, err) => (error ? reject(new Error(out + err)) : resolve(out)));
    });
    assert.match(stdout, /Туршилт ХХК/);
    assert.match(stdout, /GPS: 2, сим дугаартай: 1/);
    assert.doesNotMatch(stdout, /secret-pass/);
    const [file] = fs.readdirSync(cwd);
    assert.match(file, /^gps-sim-77-\d{4}-\d\d-\d\d\.xlsx$/);
    const content = fs.readFileSync(path.join(cwd, file), 'utf8');
    assert.ok(content.startsWith('PK'));
    assert.match(content, /<t xml:space="preserve">356000000000011<\/t>/);
    assert.match(content, /2-34 &lt;УБА&gt; &amp; Co/);
    if (process.env.KEEP_XLSX) fs.copyFileSync(path.join(cwd, file), process.env.KEEP_XLSX);
    assert.deepEqual(calls.filter((c) => !c.startsWith('GET')), ['POST /applications/77/tokens']);
  } finally {
    mock.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
