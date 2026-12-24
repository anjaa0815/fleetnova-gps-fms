// Signs in to GpsGate with the settings in .env and shows what would be imported. Changes nothing anywhere.
//   npm run gpsgate:check
import dotenv from 'dotenv';
import { fetchStatuses, fetchUsers, gpsgateSettings } from '../server/services/gpsgateClient.js';
import { findVariables, parseUtc, toRecord } from '../server/gps/gpsgateSync.js';

dotenv.config();

const { baseUrl, appId, username, password } = gpsgateSettings();
if (!username || !password) {
  console.error('GPSGATE_USERNAME / GPSGATE_PASSWORD are empty in .env');
  process.exit(1);
}

try {
  console.log(`Server: ${baseUrl}  application: ${appId}`);
  const [statuses, users] = [await fetchStatuses(), await fetchUsers()];
  const byId = new Map(users.map((u) => [u.id, u]));
  const units = statuses.filter((s) => byId.get(s.id)?.devices?.length || s.variables?.length);
  console.log(`Signed in. Accounts: ${users.length}, units with a tracker: ${units.length}, with a usable position: ${units.filter((s) => toRecord(s)).length}`);

  const names = new Map();
  for (const s of units) for (const v of s.variables || []) names.set(v.name, (names.get(v.name) || 0) + 1);
  console.log('\nVariables (name: number of units):');
  for (const [name, count] of [...names].sort((a, b) => b[1] - a[1])) console.log(`  ${name}: ${count}`);

  // moving units first, so the speed can be compared with what gps2.clix.mn itself shows
  const sample = [...units].sort((a, b) => (b.velocity?.groundSpeed || 0) - (a.velocity?.groundSpeed || 0)).slice(0, 5);
  console.log('\nSample:');
  for (const s of sample) {
    const { fuel, ignition } = findVariables(s.variables);
    console.log(`  ${s.name}`);
    console.log(`    time ${parseUtc(s.utc || s.uTC)?.toISOString() ?? '-'}  speed: raw ${s.velocity?.groundSpeed ?? '-'} -> ${Math.round(toRecord(s)?.speed ?? 0)} km/h`);
    console.log(`    fuel: ${fuel ? `${fuel.name} = ${fuel.value}` : '-'}  ignition: ${ignition ? ignition.value : '-'}`);
  }
  console.log('\nIf the km/h differs from gps2.clix.mn, set GPSGATE_SPEED_UNIT=kmh (or knots) in .env.');
} catch (error) {
  console.error(`Failed: ${error.message}`);
  if (error.status === 401) console.error('Wrong user name / password, or GPSGATE_APP_ID.');
  process.exit(1);
}
