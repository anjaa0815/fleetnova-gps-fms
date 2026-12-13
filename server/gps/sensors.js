// Sensors read from a tracker's IO elements (analog fuel level sensor, temperature, door switch, ...).
// A sensor turns the raw IO value into a real value: value = raw * multiplier + offset, or, when the
// sensor has calibration points (raw -> value, for example sensor millivolts -> litres), linear
// interpolation between the points (the way a tank is calibrated).

export const MAX_SENSORS = 8;
export const MAX_POINTS = 24;
export const SENSOR_KINDS = ['value', 'fuel'];

// Teltonika IO ids with a well-known meaning (names are translated in the UI)
export const IO_CATALOG = {
  1: { name: 'Digital input 1' },
  2: { name: 'Digital input 2' },
  3: { name: 'Digital input 3' },
  6: { name: 'Analog input 2', unit: 'mV' },
  9: { name: 'Analog input 1', unit: 'mV' },
  16: { name: 'Total odometer', unit: 'm' },
  21: { name: 'GSM signal (0-5)' },
  66: { name: 'External voltage', unit: 'mV' },
  67: { name: 'Battery voltage', unit: 'mV' },
  68: { name: 'Battery current', unit: 'mA' },
  69: { name: 'GNSS status' },
  72: { name: 'Temperature sensor 1', unit: '0.1 °C' },
  73: { name: 'Temperature sensor 2', unit: '0.1 °C' },
  74: { name: 'Temperature sensor 3', unit: '0.1 °C' },
  75: { name: 'Temperature sensor 4', unit: '0.1 °C' },
  78: { name: 'iButton ID' },
  179: { name: 'Digital output 1' },
  180: { name: 'Digital output 2' },
  181: { name: 'GNSS PDOP' },
  182: { name: 'GNSS HDOP' },
  199: { name: 'Trip odometer', unit: 'm' },
  200: { name: 'Sleep mode' },
  239: { name: 'Ignition' },
  240: { name: 'Movement' },
  241: { name: 'GSM operator' }
};

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Raw values arrive as numbers; long values (hex strings from variable length IO) are ignored here.
export const rawNumber = (v) => {
  if (finite(v)) return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return null;
};

export function applySensor(sensor, raw) {
  const x = rawNumber(raw);
  if (x === null) return null;
  // outside the valid range the reading is a fault (wire cut, sensor unplugged, short circuit): no value
  if (finite(sensor.validMin) && x < sensor.validMin) return null;
  if (finite(sensor.validMax) && x > sensor.validMax) return null;
  const pts = Array.isArray(sensor.points) ? sensor.points : [];
  if (pts.length >= 2) {
    const sorted = [...pts].sort((a, b) => a.raw - b.raw);
    // outside the calibrated range the value stays at the first / last point (a tank cannot be below empty)
    if (x <= sorted[0].raw) return sorted[0].value;
    if (x >= sorted[sorted.length - 1].raw) return sorted[sorted.length - 1].value;
    for (let i = 1; i < sorted.length; i += 1) {
      if (x <= sorted[i].raw) {
        const a = sorted[i - 1];
        const b = sorted[i];
        return a.value + ((x - a.raw) / (b.raw - a.raw)) * (b.value - a.value);
      }
    }
  }
  const mult = finite(sensor.multiplier) ? sensor.multiplier : 1;
  const off = finite(sensor.offset) ? sensor.offset : 0;
  return x * mult + off;
}

const round = (v) => (v === null ? null : Math.round(v * 100) / 100);

// io: { "9": 2450, ... } -> [{ ioId, name, unit, kind, raw, value }]
export function readSensors(sensors, io) {
  if (!Array.isArray(sensors) || !io) return [];
  return sensors.map((s) => {
    const raw = rawNumber(io[s.ioId]);
    return { ioId: s.ioId, name: s.name, unit: s.unit || '', kind: s.kind || 'value', raw, value: raw === null ? null : round(applySensor(s, raw)) };
  });
}

// { ok: true, sensors } | { ok: false, message }
export function validateSensors(input) {
  if (!Array.isArray(input)) return { ok: false, message: 'Sensors must be a list' };
  if (input.length > MAX_SENSORS) return { ok: false, message: `At most ${MAX_SENSORS} sensors per device` };
  const seen = new Set();
  const sensors = [];
  for (const item of input) {
    const ioId = Number(item?.ioId);
    if (!Number.isInteger(ioId) || ioId < 1 || ioId > 65535) return { ok: false, message: 'IO id must be a whole number between 1 and 65535' };
    if (seen.has(ioId)) return { ok: false, message: 'Each IO id can be used by one sensor only' };
    seen.add(ioId);
    const name = String(item.name ?? '').trim();
    if (!name || name.length > 40) return { ok: false, message: 'Sensor name is required (up to 40 characters)' };
    const unit = String(item.unit ?? '').trim();
    if (unit.length > 10) return { ok: false, message: 'Unit is up to 10 characters' };
    const kind = item.kind ?? 'value';
    if (!SENSOR_KINDS.includes(kind)) return { ok: false, message: 'Invalid sensor kind' };
    const multiplier = item.multiplier === undefined || item.multiplier === '' ? 1 : Number(item.multiplier);
    const offset = item.offset === undefined || item.offset === '' ? 0 : Number(item.offset);
    if (!finite(multiplier) || !finite(offset)) return { ok: false, message: 'Multiplier and offset must be numbers' };
    const limit = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
    const validMin = limit(item.validMin);
    const validMax = limit(item.validMax);
    if ((validMin !== null && !finite(validMin)) || (validMax !== null && !finite(validMax))) return { ok: false, message: 'Valid range must be numbers' };
    if (validMin !== null && validMax !== null && validMin >= validMax) return { ok: false, message: 'Valid range: the lowest value must be below the highest' };
    const rawPoints = item.points ?? [];
    if (!Array.isArray(rawPoints) || rawPoints.length > MAX_POINTS) return { ok: false, message: `At most ${MAX_POINTS} calibration points` };
    const points = [];
    for (const p of rawPoints) {
      const r = Number(p?.raw);
      const v = Number(p?.value);
      if (!finite(r) || !finite(v)) return { ok: false, message: 'Calibration points must be numbers' };
      points.push({ raw: r, value: v });
    }
    points.sort((a, b) => a.raw - b.raw);
    for (let i = 1; i < points.length; i += 1) {
      if (points[i].raw === points[i - 1].raw) return { ok: false, message: 'Calibration points need different raw values' };
    }
    if (points.length === 1) return { ok: false, message: 'Calibration needs at least 2 points' };
    sensors.push({ ioId, name, unit, kind, multiplier, offset, validMin, validMax, points });
  }
  return { ok: true, sensors };
}
