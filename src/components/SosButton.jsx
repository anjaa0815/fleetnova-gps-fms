import React, { useState } from 'react';
import { Siren, CheckCircle2 } from 'lucide-react';
import Modal from './Modal.jsx';
import { driverAppApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';
import { describeApiError } from '../utils/apiError.js';

const KINDS = [
  ['accident', 'Road accident'],
  ['breakdown', 'Vehicle breakdown'],
  ['medical', 'Medical emergency'],
  ['danger', 'In danger (attack, theft)'],
  ['other', 'Other, need help']
];

// The phone's current position for the alarm, or nothing after a few seconds / when it is refused
const currentPosition = () => new Promise((resolve) => {
  if (!('geolocation' in navigator)) return resolve(null);
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
    () => resolve(null),
    { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
  );
});

// Red SOS button for the driver: choose what happened, send. Managers get the alarm in the app, by e-mail and SMS.
export default function SosButton() {
  const { tr } = useT();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null); // { id, located }
  const [cancelled, setCancelled] = useState(false);

  const close = () => { setOpen(false); setKind(''); setNote(''); setError(''); if (cancelled) { setSent(null); setCancelled(false); } };

  const send = async () => {
    setBusy(true); setError('');
    try {
      const pos = await currentPosition();
      const res = await driverAppApi.sos({ kind, note, ...(pos || {}) });
      setSent({ id: res.data._id, located: Boolean(res.data.located) || res.duplicate === true });
    } catch (err) {
      setError(describeApiError(err, tr, 'Could not send. Call your dispatcher.'));
    } finally { setBusy(false); }
  };

  const cancel = async () => {
    setBusy(true); setError('');
    try { await driverAppApi.cancelSos(sent.id); setCancelled(true); }
    catch (err) { setError(describeApiError(err, tr, 'Something went wrong')); }
    finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" className="sos-fab" onClick={() => setOpen(true)} aria-label="SOS">
        <Siren size={22} /> <span>SOS</span>
      </button>

      <Modal isOpen={open} onClose={close} title={sent ? (cancelled ? tr("SOS cancelled") : tr("SOS sent")) : tr("Send SOS")} maxWidth="440px">
        {!sent && (
          <>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginBottom: '0.9rem' }}>
              {tr("Your manager is told at once with your location. If someone's life is in danger, call the emergency services yourself too.")}
            </p>
            <div className="sos-kinds">
              {KINDS.map(([id, label]) => (
                <button key={id} type="button" className={`sos-kind ${kind === id ? 'active' : ''}`} onClick={() => setKind(id)}>{tr(label)}</button>
              ))}
            </div>
            <div className="form-group" style={{ marginTop: '0.9rem' }}>
              <label className="form-label">{tr("What happened? (optional)")}</label>
              <textarea className="form-control" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            {error && <div className="driver-error">{error}</div>}
            <div className="driver-actions">
              <button type="button" className="btn driver-btn sos-send" disabled={!kind || busy} onClick={send}>
                <Siren size={18} /> {busy ? tr("Sending…") : tr("Send SOS")}
              </button>
              <button type="button" className="btn btn-secondary driver-btn" disabled={busy} onClick={close}>{tr("Close")}</button>
            </div>
          </>
        )}
        {sent && !cancelled && (
          <>
            <div style={{ textAlign: 'center', padding: '0.5rem 0 1rem' }}>
              <CheckCircle2 size={40} color="var(--accent-emerald)" />
              <p style={{ marginTop: '0.6rem', fontWeight: 600 }}>{tr("Your managers were told.")}</p>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                {sent.located ? tr("Your location was sent with it.") : tr("Your location was not available, tell them where you are.")}
              </p>
            </div>
            {error && <div className="driver-error">{error}</div>}
            <div className="driver-actions">
              <button type="button" className="btn btn-secondary driver-btn" disabled={busy} onClick={cancel}>{tr("Pressed by mistake: cancel SOS")}</button>
              <button type="button" className="btn btn-primary driver-btn" onClick={close}>{tr("Close")}</button>
            </div>
          </>
        )}
        {cancelled && (
          <>
            <p style={{ textAlign: 'center', padding: '0.5rem 0 1rem' }}>{tr("Your managers were told it was a false alarm.")}</p>
            <button type="button" className="btn btn-primary driver-btn" style={{ width: '100%' }} onClick={close}>{tr("Close")}</button>
          </>
        )}
      </Modal>
    </>
  );
}
