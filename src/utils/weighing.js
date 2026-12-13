// Same rules as server/utils/weighing.js. Weights are kilograms.
const round = (n) => Math.round(n * 100) / 100;
const kg = (w) => (w && Number.isFinite(Number(w.weightKg)) ? Number(w.weightKg) : null);

export function summarizeWeighings(weighings) {
  const empty = kg(weighings?.empty);
  const loaded = kg(weighings?.loaded);
  const unloaded = kg(weighings?.unloaded);
  const netKg = empty !== null && loaded !== null ? round(loaded - empty) : null;
  const receivedKg = loaded !== null && unloaded !== null ? round(loaded - unloaded) : null;
  const shortageKg = netKg !== null && receivedKg !== null ? round(netKg - receivedKg) : null;
  const shortagePct = shortageKg !== null && netKg > 0 ? round((shortageKg / netKg) * 100) : null;
  return { netKg, receivedKg, shortageKg, shortagePct };
}

// 18250.5 -> "18,250.5 кг (18.25 т)"; the unit words come from the caller so they can be translated
export function formatKg(value, units = { kg: 'kg', t: 't' }) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '-';
  const n = Number(value);
  return `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${units.kg} (${(n / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} ${units.t})`;
}
