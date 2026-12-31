import React, { useState } from 'react';
import { Scale, Pencil, Trash2 } from 'lucide-react';
import Modal from './Modal.jsx';
import { tripApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';
import { describeApiError } from '../utils/apiError.js';
import { summarizeWeighings, formatKg } from '../utils/weighing.js';

const STAGES = [
  ['empty', 'Before loading: empty vehicle'],
  ['loaded', 'After loading: loaded vehicle'],
  ['unloaded', 'After unloading: empty again']
];

const toLocalInput = (d) => {
  const x = new Date(d || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};

// Weighbridge ("пүү") records of a trip: the weight before loading, after loading and after unloading,
// with the scale name and ticket number. Net cargo and any shortage are worked out from them.
export default function WeighbridgeModal({ trip, onClose, onChanged, canDelete = false, canSetTime = false }) {
  const { tr } = useT();
  const units = { kg: tr('kg'), t: tr('t') };
  const [weighings, setWeighings] = useState(trip.weighings || {});
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ weightKg: '', place: '', ticketNo: '', at: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const summary = summarizeWeighings(weighings);

  const edit = (stage) => {
    const w = weighings[stage];
    setForm({ weightKg: w ? String(w.weightKg) : '', place: w?.place || '', ticketNo: w?.ticketNo || '', at: w ? toLocalInput(w.at) : toLocalInput() });
    setError('');
    setEditing(stage);
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = { weightKg: Number(form.weightKg), place: form.place, ticketNo: form.ticketNo };
      if (canSetTime && form.at) body.at = new Date(form.at).toISOString();
      const res = await tripApi.setWeighing(trip._id, editing, body);
      setWeighings(res.data.weighings);
      setEditing(null);
      onChanged?.();
    } catch (err) {
      setError(describeApiError(err, tr, 'Could not save the weight'));
    } finally { setBusy(false); }
  };

  const remove = async (stage) => {
    if (!window.confirm(tr('Delete this weighing?'))) return;
    setBusy(true); setError('');
    try {
      const res = await tripApi.clearWeighing(trip._id, stage);
      setWeighings(res.data.weighings);
      onChanged?.();
    } catch (err) {
      setError(describeApiError(err, tr, 'Something went wrong'));
    } finally { setBusy(false); }
  };

  return (
    <Modal isOpen onClose={onClose} title={`${tr('Weighbridge')}: ${trip.tripId}`} maxWidth="520px">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {STAGES.map(([stage, label]) => {
          const w = weighings[stage];
          return (
            <div key={stage} className="weigh-stage">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)' }}>{tr(label)}</div>
                {editing !== stage && (
                  <div style={{ display: 'flex', gap: '0.35rem' }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => edit(stage)}>
                      {w ? <><Pencil size={12} /> {tr('Edit')}</> : <><Scale size={12} /> {tr('Record')}</>}
                    </button>
                    {w && canDelete && (
                      <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => remove(stage)} aria-label={tr('Delete')}><Trash2 size={12} /></button>
                    )}
                  </div>
                )}
              </div>

              {editing !== stage && (w ? (
                <div style={{ marginTop: '0.35rem' }}>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>{formatKg(w.weightKg, units)}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {new Date(w.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {w.place ? ` · ${w.place}` : ''}{w.ticketNo ? ` · №${w.ticketNo}` : ''}{w.by ? ` · ${w.by}` : ''}
                  </div>
                </div>
              ) : (
                <div style={{ marginTop: '0.35rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>{tr('Not weighed yet')}</div>
              ))}

              {editing === stage && (
                <div style={{ marginTop: '0.6rem' }}>
                  <div className="form-group">
                    <label className="form-label">{tr('Weight (kg)')}</label>
                    <input className="form-control" type="number" inputMode="decimal" min="0" step="any" autoFocus value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} />
                  </div>
                  <div className="grid-cols-2" style={{ gap: '0.6rem' }}>
                    <div className="form-group">
                      <label className="form-label">{tr('Scale / place')}</label>
                      <input className="form-control" maxLength={80} value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{tr('Ticket number')}</label>
                      <input className="form-control" maxLength={40} value={form.ticketNo} onChange={(e) => setForm({ ...form, ticketNo: e.target.value })} />
                    </div>
                  </div>
                  {canSetTime && (
                    <div className="form-group">
                      <label className="form-label">{tr('Time on the ticket')}</label>
                      <input className="form-control" type="datetime-local" value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} />
                    </div>
                  )}
                  <div className="driver-actions">
                    <button type="button" className="btn btn-primary driver-btn" disabled={busy || !form.weightKg} onClick={save}>{busy ? '…' : tr('Save')}</button>
                    <button type="button" className="btn btn-secondary driver-btn" disabled={busy} onClick={() => setEditing(null)}>{tr('Cancel')}</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        <div className="weigh-summary">
          <div><span>{tr('Net cargo (loaded − empty)')}</span><strong>{formatKg(summary.netKg, units)}</strong></div>
          <div><span>{tr('Received at the destination')}</span><strong>{formatKg(summary.receivedKg, units)}</strong></div>
          <div>
            <span>{tr('Shortage')}</span>
            <strong style={{ color: summary.shortagePct > 0.5 ? 'var(--text-danger)' : undefined }}>
              {summary.shortageKg === null ? '-' : `${formatKg(summary.shortageKg, units)} · ${summary.shortagePct ?? 0}%`}
            </strong>
          </div>
        </div>

        {error && <div className="driver-error">{error}</div>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>{tr('Close')}</button>
      </div>
    </Modal>
  );
}
