import React, { useState } from 'react';
import { Smartphone } from 'lucide-react';
import { useT } from '../i18n/LanguageContext.jsx';
import usePhoneTracking from '../hooks/usePhoneTracking.js';

const KEY = 'hutuch_phone_tracking';
const read = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };

// Shown during a running trip when the vehicle's tracker is this phone: shares the position with the managers
export default function PhoneTrackingCard() {
  const { tr } = useT();
  const [on, setOn] = useState(read);
  const { status, lastSentAt, problem } = usePhoneTracking(on);

  const toggle = () => {
    const next = !on;
    setOn(next);
    try { localStorage.setItem(KEY, next ? 'on' : 'off'); } catch { /* ignore */ }
  };

  let line;
  if (!on) line = tr("Location sharing is off");
  else if (status === 'denied') line = tr("Location is blocked. Allow location for this site in the browser settings.");
  else if (status === 'unsupported') line = tr("This phone cannot share its location");
  else if (status === 'starting') line = tr("Waiting for the GPS signal…");
  else if (problem) line = tr("No connection, will retry. Positions are kept.");
  else if (lastSentAt) line = tr("Sharing location · last sent {time}", { time: lastSentAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
  else line = tr("Sharing location…");

  const good = on && status === 'sharing' && !problem;
  return (
    <div className="card phone-tracking" style={{ borderColor: good ? 'rgba(16,185,129,0.4)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
        <Smartphone size={20} color={good ? 'var(--accent-emerald)' : 'var(--text-muted)'} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{tr("My phone is the vehicle's GPS")}</div>
          <div style={{ fontSize: '0.78rem', color: status === 'denied' ? 'var(--text-danger)' : 'var(--text-secondary)' }}>{line}</div>
        </div>
        <button type="button" role="switch" aria-checked={on} onClick={toggle} className={`switch ${on ? 'on' : ''}`} aria-label={tr("Share my location")}>
          <span />
        </button>
      </div>
      {on && <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>{tr("Keep this app open with the screen on while driving.")}</div>}
    </div>
  );
}
