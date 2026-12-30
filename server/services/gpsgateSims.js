// The SIM list of a GpsGate application: one row per tracker
import { parseUtc } from './gpsgateClient.js';

const ONLINE_MS = 5 * 60 * 1000;
const SIM_FIELD = /phone|mobile|msisdn|sim(number|card)?$/i;

export const SIM_HEADER = ['№', 'Машин', 'Сим дугаар', 'IMEI', 'Төхөөрөмж', 'Сүүлд холбогдсон (УБ цаг)', 'Төлөв', 'Тайлбар'];

// The name of the phone field is not the same in every GpsGate version
export function simOf(device) {
  for (const [key, value] of Object.entries(device || {})) {
    if (SIM_FIELD.test(key) && ['string', 'number'].includes(typeof value) && /\d{6}/.test(String(value).replace(/[\s-]/g, ''))) {
      return String(value).trim();
    }
  }
  return '';
}

const localTime = (date) => date.toLocaleString('sv-SE', { timeZone: 'Asia/Ulaanbaatar' }).slice(0, 16);

export function simRows(users, statuses, now = Date.now()) {
  const statusById = new Map(statuses.map((s) => [s.id, s]));
  const rows = [];
  for (const user of users) {
    const status = statusById.get(user.id);
    const seen = parseUtc(status?.deviceActivity) || parseUtc(status?.utc || status?.uTC);
    const state = !seen ? 'Холбогдоогүй' : now - seen.getTime() <= ONLINE_MS ? 'Онлайн' : 'Офлайн';
    for (const device of user.devices || []) {
      rows.push([
        String(user.name || user.username || user.id).trim(),
        simOf(device), String(device.imei || ''), String(device.name || ''),
        seen ? localTime(seen) : '', state, String(user.description || '').trim()
      ]);
    }
  }
  rows.sort((a, b) => a[0].localeCompare(b[0], 'mn', { numeric: true }));
  return rows.map((row, i) => [String(i + 1), ...row]);
}
