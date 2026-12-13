// Weighbridge records of a trip, in kilograms:
//   empty    - the vehicle before loading
//   loaded   - the vehicle after loading
//   unloaded - the vehicle after unloading at the destination
// net cargo = loaded - empty; received = loaded - unloaded; shortage = net - received
export const WEIGH_STAGES = ['empty', 'loaded', 'unloaded'];
export const MAX_WEIGHT_KG = 200000;

const round = (n) => Math.round(n * 100) / 100;
const kg = (w) => (w && Number.isFinite(Number(w.weightKg)) ? Number(w.weightKg) : null);

export function weighingSummary(weighings = {}) {
  const empty = kg(weighings?.empty);
  const loaded = kg(weighings?.loaded);
  const unloaded = kg(weighings?.unloaded);
  const netKg = empty !== null && loaded !== null ? round(loaded - empty) : null;
  const receivedKg = loaded !== null && unloaded !== null ? round(loaded - unloaded) : null;
  const shortageKg = netKg !== null && receivedKg !== null ? round(netKg - receivedKg) : null;
  const shortagePct = shortageKg !== null && netKg > 0 ? round((shortageKg / netKg) * 100) : null;
  return { netKg, receivedKg, shortageKg, shortagePct };
}

// The weights must make sense together. Returns an error text, or null.
export function checkSequence(weighings) {
  const empty = kg(weighings?.empty);
  const loaded = kg(weighings?.loaded);
  const unloaded = kg(weighings?.unloaded);
  if (empty !== null && loaded !== null && loaded <= empty) return 'The loaded weight must be more than the empty weight';
  if (loaded !== null && unloaded !== null && unloaded >= loaded) return 'The weight after unloading must be less than the loaded weight';
  return null;
}
