// Live link to a GpsGate server: its tracked users become our vehicles and trackers, and their latest positions go
// through the normal ingestion (map, history, geofence / speed / fuel alerts, trips, reports). Read-only towards GpsGate.
import { DataEngine } from '../models/dataEngine.js';
import { runWithTenant, runAsSystem } from '../middleware/tenantContext.js';
import { createOrganizationWithAdmin } from '../services/organizationService.js';
import { fetchStatuses, fetchUsers, gpsgateConfigured, gpsgateSettings } from '../services/gpsgateClient.js';
import { ingestRecords, validateRecord } from './ingestion.js';

const USERS_REFRESH_MS = 10 * 60 * 1000;
const FUEL_IO = 9001; // our own IO id for the GpsGate fuel variable (Teltonika ids stay below it)
const SPEED_TO_KMH = { ms: 3.6, kmh: 1, knots: 1.852 };

const idOf = (ref) => String(ref?._id || ref || '');

// GpsGate times are UTC; a missing zone must not be read as local time. Year 1 means "never".
export function parseUtc(value) {
  if (!value || String(value).startsWith('0001')) return null;
  const text = String(value);
  const date = new Date(/(z|[+-]\d\d:?\d\d)$/i.test(text) ? text : `${text}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function findVariables(variables, env = process.env) {
  const list = Array.isArray(variables) ? variables : [];
  const named = (test) => list.find((v) => test(String(v?.name || '').toLowerCase()));
  const wanted = String(env.GPSGATE_FUEL_VARIABLE || '').toLowerCase();
  const fuel = wanted
    ? named((n) => n === wanted)
    : named((n) => n.includes('fuel') || n.includes('түлш')) || named((n) => n === 'customanalog1');
  const ignition = named((n) => n === 'ignition' || n === 'асаалт');
  return { fuel, ignition };
}

// One GpsGate user status -> one position record of ours, or null when it has no usable time / position
export function toRecord(status, env = process.env) {
  const timestamp = parseUtc(status?.utc || status?.uTC);
  const lat = Number(status?.position?.latitude);
  const lng = Number(status?.position?.longitude);
  if (!timestamp || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const factor = SPEED_TO_KMH[env.GPSGATE_SPEED_UNIT] ?? SPEED_TO_KMH.ms;
  const { fuel, ignition } = findVariables(status.variables, env);
  const io = {};
  const fuelValue = fuel ? Number.parseFloat(fuel.value) : NaN;
  if (Number.isFinite(fuelValue)) io[FUEL_IO] = fuelValue;
  if (ignition) io[239] = ['true', '1', 'on'].includes(String(ignition.value).toLowerCase()) ? 1 : 0;

  const record = {
    timestamp,
    lat,
    lng,
    speed: (Number(status.velocity?.groundSpeed ?? status.velocity?.speed) || 0) * factor,
    heading: Number(status.velocity?.heading) || 0,
    altitude: Number(status.position?.altitude) || 0,
    satellites: 0,
    io
  };
  return validateRecord(record) ? record : null;
}

const fuelSensor = (env = process.env) => ({
  ioId: FUEL_IO,
  name: 'Түлш',
  unit: env.GPSGATE_FUEL_UNIT || 'л',
  kind: 'fuel',
  multiplier: Number(env.GPSGATE_FUEL_MULTIPLIER) || 1,
  offset: 0,
  validMin: 0, // GpsGate reports a disconnected sensor as a negative value
  validMax: null,
  points: []
});

// The organization the GpsGate fleet belongs to: GPSGATE_ORG_NAME, created with its administrator on first start
async function resolveOrganization() {
  const name = String(process.env.GPSGATE_ORG_NAME || 'CLIX GPS').trim();
  const existing = await runAsSystem(() => DataEngine.findOne('organizations', { name }));
  if (existing) return existing;

  const email = process.env.GPSGATE_ORG_ADMIN_EMAIL;
  const password = process.env.GPSGATE_ORG_ADMIN_PASSWORD;
  if (email && password) {
    const { org } = await runAsSystem(() => createOrganizationWithAdmin({
      organizationName: name,
      plan: 'enterprise',
      admin: { name: 'Администратор', email, password }
    }));
    console.log(`[GpsGate] Organization "${name}" created; sign in with GPSGATE_ORG_ADMIN_EMAIL.`);
    return org;
  }

  const all = await runAsSystem(() => DataEngine.find('organizations', {}));
  if (all.length === 1) return all[0];
  throw new Error(`Organization "${name}" not found: set GPSGATE_ORG_ADMIN_EMAIL and GPSGATE_ORG_ADMIN_PASSWORD to create it, or set GPSGATE_ORG_NAME to an existing one`);
}

async function createVehicle(orgId, user, name) {
  const taken = await DataEngine.findOne('vehicles', { registrationNumber: name.toUpperCase() });
  // the same plate already entered by hand and without a tracker: attach to it instead of duplicating
  if (taken && !(await DataEngine.findOne('devices', { vehicle: taken._id }))) return taken;
  return DataEngine.create('vehicles', {
    orgId,
    vehicleId: `GG-${user.id}`,
    registrationNumber: (taken ? `${name} (${user.id})` : name).toUpperCase(),
    vehicleType: 'Truck',
    brand: 'GPSGate',
    model: String(user.description || '').trim() || '-',
    fuelType: 'Diesel',
    currentMileage: 0,
    status: 'Available',
    notes: 'gps2.clix.mn-ээс автоматаар бүртгэсэн'
  });
}

let knownUsers = new Map();
let usersFetchedAt = 0;

async function loadUsers(statuses) {
  const unknown = statuses.some((s) => !knownUsers.has(s.id));
  if (!usersFetchedAt || unknown || Date.now() - usersFetchedAt > USERS_REFRESH_MS) {
    knownUsers = new Map((await fetchUsers()).map((u) => [u.id, u]));
    usersFetchedAt = Date.now();
  }
  return knownUsers;
}

// One pass: returns { units, created, positions, skipped }
export async function syncOnce() {
  const statuses = await fetchStatuses();
  const users = await loadUsers(statuses);
  const org = await resolveOrganization();
  const orgId = String(org._id);
  const result = { units: 0, created: 0, positions: 0, skipped: 0 };

  await runWithTenant({ orgId }, async () => {
    const devices = await DataEngine.find('devices', {});
    const byExternal = new Map(devices.filter((d) => d.externalId).map((d) => [d.externalId, d]));

    for (const status of statuses) {
      const user = users.get(status.id) || {};
      const tracker = user.devices?.[0];
      // accounts without a tracker (administrators, viewers) are not vehicles
      if (!tracker && !status.variables?.length) continue;
      result.units += 1;

      const externalId = `gpsgate:${status.id}`;
      const name = String(status.name || user.name || user.username || `Нэгж ${status.id}`).trim();
      try {
        let device = byExternal.get(externalId);
        const record = toRecord(status);
        if (!device) {
          const imei = String(tracker?.imei || `gpsgate-${status.id}`).trim();
          // an identifier already registered here or by another organization is left alone
          if (await runAsSystem(() => DataEngine.findOne('devices', { imei }))) {
            result.skipped += 1;
            continue;
          }
          const vehicle = await createVehicle(orgId, { ...user, id: status.id }, name);
          device = await DataEngine.create('devices', {
            orgId,
            name,
            imei,
            externalId,
            protocol: 'gpsgate',
            vehicle: idOf(vehicle),
            simNumber: '',
            sensors: record && record.io[FUEL_IO] !== undefined ? [fuelSensor()] : [],
            lastSeenAt: null,
            lastPosition: null
          });
          result.created += 1;
        } else if (!device.sensors?.length && record && record.io[FUEL_IO] !== undefined) {
          await DataEngine.updateById('devices', device._id, { sensors: [fuelSensor()] });
        }

        const previous = device.lastPosition?.timestamp ? new Date(device.lastPosition.timestamp).getTime() : 0;
        const isNew = Boolean(record) && record.timestamp.getTime() > previous;
        if (isNew) {
          await ingestRecords(device, [record]);
          result.positions += 1;
        }

        // "online" must follow when GpsGate last heard from the tracker, not when we asked
        const seen = [parseUtc(status.deviceActivity), parseUtc(status.utc || status.uTC)]
          .filter(Boolean)
          .map((d) => Math.min(d.getTime(), Date.now()));
        const lastSeenAt = seen.length ? new Date(Math.max(...seen)).toISOString() : null;
        const stored = device.lastSeenAt ? new Date(device.lastSeenAt).toISOString() : null;
        if (isNew || lastSeenAt !== stored) await DataEngine.updateById('devices', device._id, { lastSeenAt });
      } catch (error) {
        result.skipped += 1;
        console.error(`[GpsGate] Unit ${status.id} failed: ${error.message}`);
      }
    }
  });
  return result;
}

// Polls until the process ends. A slow or failing pass never overlaps the next one.
export function startGpsGateSync() {
  if (!gpsgateConfigured()) {
    console.log('[GpsGate] Not configured (set GPSGATE_USERNAME and GPSGATE_PASSWORD to link a GpsGate server).');
    return;
  }
  const seconds = Math.max(Number(process.env.GPSGATE_POLL_SECONDS) || 30, 1);
  const { baseUrl, appId } = gpsgateSettings();
  console.log(`[GpsGate] Reading ${baseUrl} (application ${appId}) every ${seconds} s`);
  let announced = false;
  let lastError = '';

  const run = async () => {
    try {
      const r = await syncOnce();
      if (!announced || r.created) {
        console.log(`[GpsGate] ${r.units} units, ${r.created} new, ${r.positions} new positions, ${r.skipped} skipped`);
        announced = true;
      }
      lastError = '';
    } catch (error) {
      // the same failure is logged once, not on every pass
      if (error.message !== lastError) console.error(`[GpsGate] ${error.message}`);
      lastError = error.message;
    }
    setTimeout(run, seconds * 1000).unref();
  };
  run();
}
