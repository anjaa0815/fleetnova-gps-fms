import { applySensor, rawNumber } from '../gps/sensors.js';

// Fuel level report from a tank sensor (see gps/sensors.js): start / end level, refuelling, drain (theft) and the
// litres actually burnt. Events are detected while the vehicle STANDS (a tank moves and sloshes while driving):
//  - a standing period whose level ends at least `eventL` above where it began = refuelling
//  - ... at least `eventL` below = drain
//  - consumption = start + refuelled - end - drained (mass balance, so slosh while driving cancels out)

const STILL_KMH = 3;
const GAP_MS = 20 * 60 * 1000; // a longer silence ends a standing period (the tracker was off or out of coverage)
const MEDIAN = 5;
const MAX_SERIES = 240;
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export const fuelSensorOf = (sensors) => (sensors || []).find((s) => s.kind === 'fuel') || null;

// Smallest change reported as an event: 10% of the tank (the calibrated maximum), between 5 and 20 litres
export function eventThreshold(sensor) {
  const top = Math.max(0, ...(sensor.points || []).map((p) => p.value));
  return top > 0 ? Math.min(20, Math.max(5, top * 0.1)) : 8;
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export function createFuelTracker({ sensor, eventL = eventThreshold(sensor) }) {
  const window = [];
  const series = [];
  const events = [];
  let first = null;
  let last = null;
  let refuelL = 0;
  let drainL = 0;
  let run = null; // standing period: { start, points: [{t, v}], lastT }

  const closeRun = () => {
    if (run && run.points.length >= 2) {
      const n = Math.min(3, Math.floor(run.points.length / 2));
      const begin = median(run.points.slice(0, n).map((p) => p.v));
      const end = median(run.points.slice(-n).map((p) => p.v));
      const delta = end - begin;
      if (delta >= eventL) {
        refuelL += delta;
        events.push({ type: 'refuel', t: new Date(run.points[0].t).toISOString(), endT: new Date(run.lastT).toISOString(), liters: round(delta), from: round(begin), to: round(end), lat: run.lat, lng: run.lng });
      } else if (delta <= -eventL) {
        drainL += -delta;
        events.push({ type: 'drain', t: new Date(run.points[0].t).toISOString(), endT: new Date(run.lastT).toISOString(), liters: round(-delta), from: round(begin), to: round(end), lat: run.lat, lng: run.lng });
      }
    }
    run = null;
  };

  return {
    // point: { timestamp (ms), speed, lat, lng, attributes }
    push(point) {
      const raw = rawNumber(point.attributes?.[`io${sensor.ioId}`]);
      if (raw === null) return;
      const value = applySensor(sensor, raw);
      if (value === null) return; // sensor fault / outside the valid range
      window.push(value);
      if (window.length > MEDIAN) window.shift();
      const v = median(window);
      const t = point.timestamp;
      if (!first) first = { t, v };
      last = { t, v };
      series.push({ t, v: round(v) });

      if (point.speed <= STILL_KMH) {
        if (run && t - run.lastT > GAP_MS) closeRun();
        if (!run) run = { points: [], lastT: t, lat: point.lat, lng: point.lng };
        run.points.push({ t, v });
        run.lastT = t;
      } else {
        closeRun();
      }
    },
    finish() {
      closeRun();
      if (!first) return null;
      const consumedL = Math.max(0, first.v + refuelL - last.v - drainL);
      const stride = Math.max(1, Math.ceil(series.length / MAX_SERIES));
      const thin = series.filter((_, i) => i % stride === 0 || i === series.length - 1);
      return {
        sensorName: sensor.name,
        unit: sensor.unit || 'l',
        startL: round(first.v),
        endL: round(last.v),
        refuelL: round(refuelL),
        refuelCount: events.filter((e) => e.type === 'refuel').length,
        drainL: round(drainL),
        drainCount: events.filter((e) => e.type === 'drain').length,
        consumedL: round(consumedL),
        thresholdL: round(eventL),
        samples: series.length,
        events,
        series: thin.map((p) => ({ t: new Date(p.t).toISOString(), v: p.v }))
      };
    }
  };
}
