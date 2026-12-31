import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Plus, Trash2, Fuel } from 'lucide-react';
import Modal from './Modal.jsx';
import { deviceApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';

const REFRESH_MS = 10000;

const pointsToText = (points = []) => points.map((p) => `${p.raw} = ${p.value}`).join('\n');

// "500 = 0" / "500 0" / "500:0" per line
const textToPoints = (text) =>
  String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [raw, value] = line.split(/[=:\s;,]+/);
      return { raw: Number(raw), value: Number(value) };
    });

// Script of other tracking systems: "0:1.00#null,1.00:4.94#0:64,4.94:15.00#null" = between 1.00 and 4.94 V the level
// runs linearly 0..64, outside that range the reading is invalid. Volts are converted to millivolts (x1000).
export function parseVoltScript(text) {
  const parts = String(text || '').trim().split(',').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const points = [];
  let validMin = null;
  let validMax = null;
  for (const part of parts) {
    const m = part.match(/^(-?[\d.]+):(-?[\d.]+)#(null|(-?[\d.]+):(-?[\d.]+))$/i);
    if (!m) return null;
    if (m[3].toLowerCase() === 'null') continue;
    const from = Math.round(Number(m[1]) * 1000);
    const to = Math.round(Number(m[2]) * 1000);
    if (validMin === null) validMin = from;
    validMax = to;
    points.push({ raw: from, value: Number(m[4]) }, { raw: to, value: Number(m[5]) });
  }
  if (!points.length) return null;
  const unique = points.filter((p, i) => !points.slice(0, i).some((q) => q.raw === p.raw));
  return { validMin, validMax, points: unique };
}

const toForm = (s) => ({
  validMin: s.validMin ?? '',
  validMax: s.validMax ?? '',
  ioId: String(s.ioId),
  name: s.name,
  unit: s.unit || '',
  kind: s.kind || 'value',
  multiplier: String(s.multiplier ?? 1),
  offset: String(s.offset ?? 0),
  pointsText: pointsToText(s.points)
});

// Small line chart of a sensor over the last day
function Sparkline({ history, index }) {
  const pts = history.map((h) => ({ t: new Date(h.t).getTime(), v: h.values[index] })).filter((p) => p.v !== null && p.v !== undefined);
  if (pts.length < 2) return null;
  const w = 520;
  const h = 70;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const t0 = pts[0].t;
  const span = pts[pts.length - 1].t - t0 || 1;
  const y = (v) => (max === min ? h / 2 : h - 6 - ((v - min) / (max - min)) * (h - 12));
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${(((p.t - t0) / span) * (w - 4) + 2).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: '70px', marginTop: '0.5rem' }} role="img">
      <path d={path} fill="none" stroke="var(--accent-cyan)" strokeWidth="2" />
      <text x="4" y="12" fill="var(--text-muted)" fontSize="10">{Math.round(max * 10) / 10}</text>
      <text x="4" y={h - 2} fill="var(--text-muted)" fontSize="10">{Math.round(min * 10) / 10}</text>
    </svg>
  );
}

// What the tracker reports (raw IO elements) and the sensors made from them, for example an analog fuel level
// sensor: the voltage on AIN1 is turned into litres with a calibration table.
export default function DeviceDataModal({ device, onClose, onSaved }) {
  const { tr } = useT();
  const [data, setData] = useState(null);
  const [forms, setForms] = useState(null); // editable sensor list, set once from the server
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [scriptText, setScriptText] = useState({}); // import box per sensor

  const load = useCallback(async () => {
    try {
      const res = await deviceApi.data(device._id);
      setData(res.data);
      setForms((cur) => cur ?? res.data.sensors.map(toForm));
      setError(null);
    } catch (err) {
      setError(tr(err.message));
    }
  }, [device._id, tr]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const update = (i, patch) => setForms((f) => f.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const addSensor = (el) =>
    setForms((f) => [
      ...f,
      { ioId: el ? String(el.ioId) : '', name: el?.name ? tr(el.name) : '', unit: '', kind: 'value', multiplier: '1', offset: '0', pointsText: '', validMin: '', validMax: '' }
    ]);
  const removeSensor = (i) => setForms((f) => f.filter((_, idx) => idx !== i));

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const sensors = forms.map((f) => ({
        ioId: Number(f.ioId),
        name: f.name,
        unit: f.unit,
        kind: f.kind,
        multiplier: f.multiplier,
        offset: f.offset,
        validMin: f.validMin,
        validMax: f.validMax,
        points: textToPoints(f.pointsText)
      }));
      await deviceApi.update(device._id, { sensors });
      setNotice(tr('Sensors saved'));
      setForms(null);
      await load();
      onSaved?.();
    } catch (err) {
      setError(tr(err.message || 'Failed to save the sensors'));
    } finally {
      setSaving(false);
    }
  };

  const valueOf = (ioId) => data?.sensorValues.find((v) => v.ioId === Number(ioId));
  const indexOf = (ioId) => data?.sensors.findIndex((s) => s.ioId === Number(ioId)) ?? -1;
  const msg = (kind) => ({ padding: '0.6rem 0.9rem', borderRadius: 'var(--radius-md)', fontSize: '0.85rem', marginBottom: '0.75rem', backgroundColor: kind === 'ok' ? 'rgba(16,185,129,.15)' : 'rgba(244,63,94,.15)', color: kind === 'ok' ? 'var(--text-success)' : 'var(--text-danger)' });

  return (
    <Modal isOpen onClose={onClose} title={`${tr('Device data and sensors')} — ${device.name}`} maxWidth="860px">
      {error && <div style={msg('error')}>{error}</div>}
      {notice && <div style={msg('ok')}>{notice}</div>}

      {!data ? (
        <p style={{ color: 'var(--text-secondary)' }}>{tr('Loading...')}</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <h4 style={{ fontWeight: 700 }}>{tr('Data the tracker sends')}</h4>
              <button className="btn btn-secondary btn-sm" onClick={load} title={tr('Refresh')}>
                <RefreshCw size={14} />
              </button>
            </div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.6rem' }}>
              {data.reportedAt
                ? tr('Last report: {time}. The list refreshes every 10 seconds.', { time: new Date(data.reportedAt).toLocaleString() })
                : tr('The tracker has not reported yet.')}{' '}
              {tr('A fuel sensor on an analog input shows up as its voltage in millivolts (Analog input 1 = IO 9); make sure the input is enabled in the tracker configuration (Teltonika Configurator, I/O).')}
            </p>
            {data.elements.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{tr('No IO data received yet.')}</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>IO</th>
                    <th>{tr('Meaning')}</th>
                    <th>{tr('Raw value')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.elements.map((e) => (
                    <tr key={e.ioId}>
                      <td>{e.ioId}</td>
                      <td>{e.name ? tr(e.name) : <span style={{ color: 'var(--text-muted)' }}>{tr('Unknown')}</span>}</td>
                      <td>
                        <strong>{e.raw}</strong> {e.unit}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {e.numeric && !forms?.some((f) => Number(f.ioId) === e.ioId) && (
                          <button className="btn btn-secondary btn-sm" onClick={() => addSensor(e)}>
                            <Plus size={12} /> {tr('Make a sensor')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <h4 style={{ fontWeight: 700 }}>{tr('Sensors')}</h4>
              <button className="btn btn-secondary btn-sm" onClick={() => addSensor(null)} disabled={(forms?.length || 0) >= 8}>
                <Plus size={12} /> {tr('Add sensor')}
              </button>
            </div>
            {(forms || []).length === 0 && <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{tr('No sensors yet. Pick a row above and press "Make a sensor".')}</p>}

            {(forms || []).map((f, i) => {
              const live = valueOf(f.ioId);
              const idx = indexOf(f.ioId);
              return (
                <div key={i} style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: '0.9rem', marginBottom: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <strong style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
                      {f.kind === 'fuel' && <Fuel size={16} color="var(--accent-cyan)" />}
                      {f.name || tr('New sensor')}
                    </strong>
                    <span style={{ fontSize: '0.85rem' }}>
                      {live && live.value !== null ? (
                        <>
                          <strong>{live.value}</strong> {live.unit} <span style={{ color: 'var(--text-muted)' }}>({tr('raw')} {live.raw})</span>
                        </>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>{tr('Save to see the value')}</span>
                      )}
                    </span>
                    <button className="btn btn-danger btn-sm" onClick={() => removeSensor(i)} title={tr('Delete')}>
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.6rem' }}>
                    <div className="form-group">
                      <label className="form-label">{tr('IO id')}</label>
                      <input className="form-control" type="number" min="1" max="65535" value={f.ioId} onChange={(e) => update(i, { ioId: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Name')}</label>
                      <input className="form-control" maxLength={40} value={f.name} onChange={(e) => update(i, { name: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Type')}</label>
                      <select className="form-control" value={f.kind} onChange={(e) => update(i, { kind: e.target.value, unit: e.target.value === 'fuel' && !f.unit ? 'l' : f.unit })}>
                        <option value="value">{tr('Other value')}</option>
                        <option value="fuel">{tr('Fuel level')}</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Unit')}</label>
                      <input className="form-control" maxLength={10} value={f.unit} onChange={(e) => update(i, { unit: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Multiplier')}</label>
                      <input className="form-control" type="number" step="any" value={f.multiplier} onChange={(e) => update(i, { multiplier: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Offset')}</label>
                      <input className="form-control" type="number" step="any" value={f.offset} onChange={(e) => update(i, { offset: e.target.value })} />
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label">{tr('Calibration table (optional): raw = value, one per line')}</label>
                    <textarea
                      className="form-control"
                      rows={4}
                      placeholder={'500 = 0\n2500 = 100\n4500 = 200'}
                      value={f.pointsText}
                      onChange={(e) => update(i, { pointsText: e.target.value })}
                      style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}
                    />
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {tr('With 2 or more points the value is interpolated between them (for example sensor millivolts = litres in the tank). Without a table: value = raw × multiplier + offset.')}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.6rem' }}>
                    <div className="form-group">
                      <label className="form-label">{tr('Valid from (raw)')}</label>
                      <input className="form-control" type="number" step="any" value={f.validMin} onChange={(e) => update(i, { validMin: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Valid up to (raw)')}</label>
                      <input className="form-control" type="number" step="any" value={f.validMax} onChange={(e) => update(i, { validMax: e.target.value })} />
                    </div>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.6rem' }}>
                    {tr('Readings outside the valid range (sensor unplugged, wire cut) give no value. Leave empty for no limit.')}
                  </span>

                  <div className="form-group">
                    <label className="form-label">{tr('Import a script from another system (volts)')}</label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        className="form-control"
                        placeholder="0:1.00#null,1.00:4.94#0:64,4.94:15.00#null"
                        value={scriptText[i] || ''}
                        onChange={(e) => setScriptText((t) => ({ ...t, [i]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          const r = parseVoltScript(scriptText[i]);
                          if (!r) return setError(tr('The script could not be read. Expected for example 0:1.00#null,1.00:4.94#0:64,4.94:15.00#null'));
                          setError(null);
                          update(i, { validMin: String(r.validMin), validMax: String(r.validMax), pointsText: pointsToText(r.points), multiplier: '1', offset: '0' });
                        }}
                      >
                        {tr('Import')}
                      </button>
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {tr('Volts are converted to millivolts (the tracker reports millivolts).')}
                    </span>
                  </div>
                  {idx >= 0 && <Sparkline history={data.history} index={idx} />}
                </div>
              );
            })}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button className="btn btn-secondary" onClick={onClose}>{tr('Close')}</button>
              <button className="btn btn-primary" onClick={save} disabled={saving || !forms}>
                {saving ? tr('Saving Changes...') : tr('Save Changes')}
              </button>
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
