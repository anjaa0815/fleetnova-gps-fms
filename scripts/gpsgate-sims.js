// Saves the vehicles, SIM numbers and IMEIs of one GpsGate application to an Excel file. Read-only towards GpsGate.
// Needs nothing but Node.js:  node scripts/gpsgate-sims.js --app=34 [--ask] [--apps]
import fs from 'node:fs';
import readline from 'node:readline';
import { fetchApplication, fetchApplications, fetchStatuses, fetchUsers, gpsgateSettings } from '../server/services/gpsgateClient.js';
import { SIM_HEADER, simRows } from '../server/services/gpsgateSims.js';
import { buildXlsx } from '../server/utils/xlsx.js';

const args = process.argv.slice(2);
const wrong = args.find((a) => !/^--(app=\d+|ask|apps)$/.test(a));
if (wrong) {
  console.error(`Буруу параметр: ${wrong}\nХэрэглээ: node scripts/gpsgate-sims.js --app=34 [--ask] [--apps]`);
  process.exit(1);
}
if (fs.existsSync('.env')) process.loadEnvFile('.env');
const app = args.find((a) => a.startsWith('--app='))?.slice(6);
if (app) process.env.GPSGATE_APP_ID = app;

async function askLogin() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = rl._writeToOutput.bind(rl);
  let hidden = false;
  rl._writeToOutput = (text) => { if (!hidden) write(text); }; // do not show the password on screen
  rl.on('close', () => { if (!process.env.GPSGATE_PASSWORD) process.exit(130); });
  const lines = rl[Symbol.asyncIterator]();

  process.env.GPSGATE_PASSWORD = '';
  process.stdout.write('GpsGate нэвтрэх нэр: ');
  process.env.GPSGATE_USERNAME = (await lines.next()).value.trim();
  process.stdout.write('Нууц үг (дэлгэцэнд харагдахгүй): ');
  hidden = true;
  process.env.GPSGATE_PASSWORD = (await lines.next()).value;
  console.log();
  rl.close();
}

const { username, password } = gpsgateSettings();
if (args.includes('--ask') || !username || !password) {
  if (!process.stdin.isTTY) {
    console.error('.env дотор GPSGATE_USERNAME / GPSGATE_PASSWORD хоосон байна.');
    process.exit(1);
  }
  await askLogin();
}

const { baseUrl, appId } = gpsgateSettings();
console.log(`Сервер: ${baseUrl}  байгууллагын дугаар: ${appId}`);

try {
  if (args.includes('--apps')) {
    const apps = await fetchApplications();
    if (!Array.isArray(apps)) throw new Error('байгууллагын жагсаалт ирсэнгүй');
    for (const a of apps) console.log(`  ${a.id}  ${a.name || ''}`);
    process.exit(0);
  }

  const users = await fetchUsers();
  const name = await fetchApplication().then((a) => a?.name, () => ''); // not every account may read it
  if (name) console.log(`Байгууллага: ${name}`);
  const rows = simRows(users, await fetchStatuses());
  if (!rows.length) {
    console.error(`${users.length} бүртгэл байгаа ч GPS төхөөрөмж алга. Байгууллагын дугаар, хэрэглэгчийн эрхээ шалгана уу.`);
    process.exit(1);
  }

  const file = `gps-sim-${appId}-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ulaanbaatar' })}.xlsx`;
  fs.writeFileSync(file, buildXlsx([SIM_HEADER, ...rows], name || 'Сим дугаар'), { mode: 0o600 });
  const withSim = rows.filter((r) => r[2]).length;
  const count = (state) => rows.filter((r) => r[6] === state).length;
  console.log(`GPS: ${rows.length}, сим дугаартай: ${withSim}, онлайн: ${count('Онлайн')}, офлайн: ${count('Офлайн')}, холбогдоогүй: ${count('Холбогдоогүй')}`);
  console.log(`Хадгалсан файл: ${file}`);
  if (!withSim) {
    const fields = [...new Set(users.flatMap((u) => u.devices || []).flatMap(Object.keys))].sort();
    console.log(`\nGpsGate сим дугаар өгсөнгүй. Төхөөрөмжийн талбарууд: ${fields.join(', ')}`);
  }
} catch (error) {
  console.error(`Амжилтгүй: ${error.message}`);
  if ([400, 401].includes(error.status)) console.error('Нэвтрэх нэр, нууц үг эсвэл байгууллагын дугаар (--app) буруу байна.');
  if (error.status === 403) console.error('Энэ хэрэглэгчид уг мэдээллийг унших эрх алга.');
  process.exit(1);
}
