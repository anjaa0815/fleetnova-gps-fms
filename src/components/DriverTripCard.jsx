import React, { useState } from 'react';
import { MapPin, Navigation, Play, CheckCircle2, Package, Clock, Route, Scale } from 'lucide-react';
import WeighbridgeModal from './WeighbridgeModal.jsx';
import { summarizeWeighings, formatKg } from '../utils/weighing.js';
import Modal from './Modal.jsx';
import { tripApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';
import { tint } from '../utils/theme.js';
import { describeApiError } from '../utils/apiError.js';

const STATUS_COLOR = { Scheduled: 'var(--accent-amber)', 'In Progress': 'var(--text-info)', Completed: 'var(--accent-emerald)', Cancelled: 'var(--text-muted)' };

// Opens the phone's maps app with directions to the destination (the picked map point, else the place name)
export function navigationUrl(trip) {
  const p = trip.destinationPoint;
  const dest = p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? `${p.lat},${p.lng}` : encodeURIComponent(trip.destination || '');
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`;
}

const when = (d) => (d ? new Date(d).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');

// One trip of the driver: big, thumb-sized buttons for starting and finishing it
export default function DriverTripCard({ trip, canStart = true, onChanged, compact = false }) {
  const { tr } = useT();
  const [confirmStart, setConfirmStart] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const [fuelUsed, setFuelUsed] = useState('');
  const [tripExpense, setTripExpense] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const color = STATUS_COLOR[trip.status] || 'var(--text-muted)';

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); onChanged?.(); setConfirmStart(false); setFinishing(false); }
    catch (err) { setError(describeApiError(err, tr, 'Something went wrong')); }
    finally { setBusy(false); }
  };

  return (
    <div className="card driver-trip-card" style={{ borderColor: trip.status === 'In Progress' ? 'rgba(59,130,246,0.5)' : undefined }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>{trip.tripId}</span>
        <span style={{ fontSize: '0.72rem', fontWeight: 700, color, border: `1px solid ${tint(color, 33)}`, background: tint(color, 9), borderRadius: 999, padding: '0.1rem 0.6rem' }}>
          {tr(trip.status)}
        </span>
      </div>

      <div className="driver-route">
        <div><MapPin size={16} color="var(--accent-emerald)" /> <strong>{trip.source}</strong></div>
        <div className="driver-route-line" />
        <div><MapPin size={16} color="var(--accent-rose)" /> <strong>{trip.destination}</strong></div>
      </div>

      <div className="driver-trip-meta">
        {trip.vehicle?.registrationNumber && <span>🚚 {trip.vehicle.registrationNumber}</span>}
        <span><Route size={13} /> {trip.distance} {tr('km')}</span>
        {trip.cargoType && <span><Package size={13} /> {tr(trip.cargoType)}</span>}
        <span><Clock size={13} /> {when(trip.status === 'Completed' ? trip.actualEndDate : trip.startDate)}{trip.status !== 'Completed' ? ` → ${when(trip.expectedEndDate)}` : ''}</span>
      </div>

      {(() => {
        const s = summarizeWeighings(trip.weighings);
        const units = { kg: tr('kg'), t: tr('t') };
        return s.netKg !== null
          ? <div style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>⚖ {tr('Net cargo')}: {formatKg(s.netKg, units)}</div>
          : null;
      })()}

      {!compact && (trip.status === 'In Progress' || trip.status === 'Scheduled') && (
        <button type="button" className="btn btn-secondary driver-btn" onClick={() => setWeighing(true)}>
          <Scale size={18} /> {tr('Weighbridge')}
        </button>
      )}

      {!compact && trip.status === 'In Progress' && (
        <div className="driver-actions">
          <a className="btn btn-secondary driver-btn" href={navigationUrl(trip)} target="_blank" rel="noopener noreferrer">
            <Navigation size={18} /> {tr("Navigate")}
          </a>
          <button type="button" className="btn btn-primary driver-btn" onClick={() => setFinishing(true)}>
            <CheckCircle2 size={18} /> {tr("Finish trip")}
          </button>
        </div>
      )}

      {!compact && trip.status === 'Scheduled' && (
        <div className="driver-actions">
          {!confirmStart ? (
            <button type="button" className="btn btn-primary driver-btn" disabled={!canStart} onClick={() => setConfirmStart(true)}>
              <Play size={18} /> {tr("Start trip")}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-primary driver-btn" disabled={busy} onClick={() => run(() => tripApi.start(trip._id))}>
                {busy ? '…' : tr("Yes, start now")}
              </button>
              <button type="button" className="btn btn-secondary driver-btn" disabled={busy} onClick={() => setConfirmStart(false)}>{tr("Cancel")}</button>
            </>
          )}
          {!canStart && <div className="driver-hint">{tr("Finish your current trip before starting another")}</div>}
        </div>
      )}

      {error && !finishing && <div className="driver-error">{error}</div>}

      {weighing && <WeighbridgeModal trip={trip} onClose={() => setWeighing(false)} onChanged={onChanged} />}

      <Modal isOpen={finishing} onClose={() => setFinishing(false)} title={tr("Finish trip")} maxWidth="420px">
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem', fontSize: '0.9rem' }}>
          {trip.source} → {trip.destination}
        </p>
        <div className="form-group">
          <label className="form-label">{tr("Fuel used (litres), if known")}</label>
          <input className="form-control" type="number" inputMode="decimal" min="0" value={fuelUsed} onChange={(e) => setFuelUsed(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label">{tr("Trip expenses, if any")}</label>
          <input className="form-control" type="number" inputMode="decimal" min="0" value={tripExpense} onChange={(e) => setTripExpense(e.target.value)} />
        </div>
        {error && <div className="driver-error">{error}</div>}
        <div className="driver-actions">
          <button type="button" className="btn btn-primary driver-btn" disabled={busy}
            onClick={() => run(() => tripApi.complete(trip._id, { fuelUsed: Number(fuelUsed) || 0, tripExpense: Number(tripExpense) || 0 }))}>
            <CheckCircle2 size={18} /> {busy ? '…' : tr("I have arrived, finish")}
          </button>
          <button type="button" className="btn btn-secondary driver-btn" disabled={busy} onClick={() => setFinishing(false)}>{tr("Cancel")}</button>
        </div>
      </Modal>
    </div>
  );
}
