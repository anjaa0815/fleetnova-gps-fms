import { applySensor, rawNumber } from './sensors.js';
import { eventThreshold } from '../reports/fuelLevel.js';

// Live fuel drain (theft) detection from a tank sensor, evaluated record by record.
// While the vehicle STANDS the level is compared with the level at the start of the standing period (median of the
// last few readings, so slosh and single spikes do not count). A drop of at least the threshold raises one alert;
// a rise (refuelling) or any movement starts a new baseline. Mirrors the report's rules (reports/fuelLevel.js).

const STILL_KMH = 3;
const MEDIAN = 5;
const GAP_MS = 20 * 60 * 1000; // a longer silence starts a new baseline
const SETTLE_MAX_MS = 5 * 60 * 1000;
const REBASE_MS = 60 * 60 * 1000; // idling burns fuel slowly: compare against at most the last hour

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

export const initialFuelState = () => ({ window: [], base: null, lastT: 0 });

// Returns { state, event } where event = { liters, from, to } when a drain was detected by this record.
export function stepFuelAlert(prev, sensor, record) {
  const state = { window: [...(prev?.window || [])], base: prev?.base || null, lastT: prev?.lastT || 0 };
  const raw = rawNumber(record.io?.[sensor.ioId]);
  if (raw === null) return { state, event: null };
  const value = applySensor(sensor, raw);
  if (value === null) return { state, event: null }; // sensor fault

  const t = record.timestamp.getTime();
  if (state.lastT && t - state.lastT > GAP_MS) {
    state.window = [];
    state.base = null;
  }
  state.lastT = t;
  state.window.push(value);
  if (state.window.length > MEDIAN) state.window.shift();
  if (state.window.length < MEDIAN) return { state, event: null }; // not smoothed yet
  const level = median(state.window);

  const threshold = eventThreshold(sensor);
  const round1 = (n) => Math.round(n * 10) / 10;
  const drainEvent = (drop) => ({ liters: round1(drop), from: round1(state.base.v), to: round1(state.base.v - drop) });

  if (record.speed > STILL_KMH) {
    // the vehicle drove off while a drain was still in progress: report what was lost so far
    const drop = state.base ? state.base.v - level : 0;
    const event = state.base?.pendingT && drop >= threshold ? drainEvent(drop) : null;
    state.base = null; // moving: slosh, no judgement
    return { state, event };
  }
  if (!state.base || t - state.base.t > REBASE_MS) {
    state.base = { v: level, t };
    return { state, event: null };
  }
  const delta = level - state.base.v;
  if (delta >= threshold) {
    state.base = { v: level, t }; // refuelled
    return { state, event: null };
  }
  if (delta <= -threshold) {
    // a drain: wait until the level stops falling so the alert carries the whole amount (or at most five minutes)
    if (!state.base.pendingT) state.base = { ...state.base, pendingT: t };
    const settled = Math.max(...state.window) - Math.min(...state.window) <= Math.max(0.5, threshold * 0.15);
    if (settled || t - state.base.pendingT >= SETTLE_MAX_MS) {
      const event = drainEvent(-delta);
      state.base = { v: level, t };
      return { state, event };
    }
  } else if (state.base.pendingT) {
    state.base = { v: state.base.v, t: state.base.t }; // it came back up: a false alarm
  }
  return { state, event: null };
}
