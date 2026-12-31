import React, { useCallback, useEffect, useState } from 'react';
import { MapContainer, Marker, Polyline } from 'react-leaflet';
import { MapPin, Clock, Truck, Navigation } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import BaseLayers from '../components/BaseLayers.jsx';
import FitBounds from '../components/FitBounds.jsx';
import LanguageSwitch from '../components/LanguageSwitch.jsx';
import { pinIcon } from '../components/LocationPicker.jsx';
import { vehicleIcon } from '../components/LiveMap.jsx';
import { publicApi } from '../services/api.js';
import ThemeSwitch from '../components/ThemeSwitch.jsx';
import { tint } from '../utils/theme.js';
import { useT } from '../i18n/LanguageContext.jsx';

const POLL_MS = 15000;

const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : '');
const eta = (minutes, tr) => {
  if (minutes === null || minutes === undefined) return null;
  if (minutes < 2) return tr('Arriving now');
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? tr('{h} h {m} min', { h, m }) : tr('{m} min', { m });
};
const ago = (iso, tr) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 90) return tr('just now');
  if (s < 3600) return tr('{m} min ago', { m: Math.round(s / 60) });
  return fmt(iso);
};

// The page the consignee opens from the link (no sign-in): where the vehicle is while the trip runs.
export default function TrackingPublic({ token }) {
  const { tr } = useT();
  const [data, setData] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await publicApi.track(token);
      setData(res.data);
      setInvalid(false);
      setOffline(false);
    } catch (err) {
      if (err.status === 404) setInvalid(true);
      else setOffline(true); // a bad moment of the network: keep showing the last answer
    }
  }, [token]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const shell = (children) => (
    <div style={{ minHeight: '100vh', background: 'var(--bg-primary)', color: 'var(--text-primary)', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-subtle)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontWeight: 700 }}>
          {data?.company.logoUrl ? (
            <img src={data.company.logoUrl} alt="" style={{ height: '28px', maxWidth: '120px', objectFit: 'contain' }} />
          ) : (
            <Navigation size={20} color={data?.company.primaryColor || '#2563eb'} />
          )}
          <span>{data?.company.name || 'Хөтөч GPS'}</span>
        </div>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.75rem 1rem 1rem', maxWidth: '900px', width: '100%', margin: '0 auto' }}>{children}</div>
    </div>
  );

  if (invalid) {
    return shell(
      <div className="card" style={{ textAlign: 'center', marginTop: '3rem' }}>
        <h2 style={{ marginBottom: '0.5rem' }}>{tr('This tracking link is not valid any more')}</h2>
        <p style={{ color: 'var(--text-secondary)' }}>{tr('The delivery may be finished or the link was switched off. Ask the sender for a new link.')}</p>
      </div>
    );
  }
  if (!data) return shell(<div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>{tr('Loading...')}</div>);

  const running = data.status === 'In Progress';
  const done = data.status === 'Completed';
  const pos = data.position;
  const statusText = done ? tr('Delivered') : running ? tr('On the way') : tr('Not started yet');
  const statusColor = done ? 'var(--accent-emerald)' : running ? 'var(--text-info)' : 'var(--accent-amber)';
  const etaText = running ? eta(data.etaMinutes, tr) : null;

  const fit = [
    ...data.trail,
    ...(pos ? [[pos.lat, pos.lng]] : []),
    ...(data.destinationPoint ? [[data.destinationPoint.lat, data.destinationPoint.lng]] : []),
    ...(!running && data.sourcePoint ? [[data.sourcePoint.lat, data.sourcePoint.lng]] : [])
  ];

  return shell(
    <>
      <div className="card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '1.05rem' }}>
            <Truck size={18} /> {data.vehicle.plate}
            {data.cargoType && <span style={{ fontWeight: 400, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>· {tr(data.cargoType)}</span>}
          </div>
          <span style={{ padding: '0.2rem 0.7rem', borderRadius: '999px', fontSize: '0.8rem', fontWeight: 600, background: tint(statusColor, 13), color: statusColor }}>{statusText}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.6rem', fontSize: '0.9rem', flexWrap: 'wrap' }}>
          <MapPin size={14} color="var(--accent-emerald)" /> {data.source} <span style={{ color: 'var(--text-secondary)' }}>→</span> <MapPin size={14} color="var(--text-danger)" /> {data.destination}
        </div>

        {running && (
          <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', marginTop: '0.9rem' }}>
            {etaText && (
              <div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>{tr('Estimated arrival in')}</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 800 }}>{etaText}</div>
                {data.remainingKm !== null && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>~{data.remainingKm} {tr('km')}</div>}
              </div>
            )}
            {pos && (
              <div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>{tr('Speed')}</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 800 }}>{pos.speed} {tr('km/h')}</div>
              </div>
            )}
          </div>
        )}
        {!running && !done && (
          <div style={{ marginTop: '0.8rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            <Clock size={13} style={{ verticalAlign: '-2px' }} /> {tr('Planned start')}: {fmt(data.startDate)} · {tr('Expected arrival')}: {fmt(data.expectedEndDate)}
            <div style={{ marginTop: '0.3rem' }}>{tr('The vehicle’s position appears here when the trip starts.')}</div>
          </div>
        )}
        {done && (
          <div style={{ marginTop: '0.8rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            {data.deliveredAt ? `${tr('Delivered')}: ${fmt(data.deliveredAt)}` : tr('The cargo was delivered.')}
          </div>
        )}
        {running && pos && (
          <div style={{ marginTop: '0.7rem', fontSize: '0.75rem', color: pos.online ? 'var(--text-secondary)' : 'var(--accent-amber)' }}>
            {pos.online ? tr('Last update') : tr('No signal from the vehicle, last known position')}: {ago(pos.timestamp, tr)}
            {offline && ` · ${tr('connection problem, retrying')}`}
          </div>
        )}
      </div>

      {(running || done || data.destinationPoint) && fit.length > 0 && (
        <div style={{ height: '55vh', minHeight: '320px', borderRadius: 'var(--radius-lg)', overflow: 'hidden', border: '1px solid var(--border-subtle)' }}>
          <MapContainer center={fit[0]} zoom={11} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
            <BaseLayers />
            <FitBounds points={fit} fitKey={data.status} />
            {data.trail.length > 1 && <Polyline positions={data.trail} pathOptions={{ color: '#2563eb', weight: 4, opacity: 0.85 }} />}
            {data.sourcePoint && <Marker position={[data.sourcePoint.lat, data.sourcePoint.lng]} icon={pinIcon('A', '#10b981')} />}
            {data.destinationPoint && <Marker position={[data.destinationPoint.lat, data.destinationPoint.lng]} icon={pinIcon('B', '#ef4444')} />}
            {running && pos && <Marker position={[pos.lat, pos.lng]} icon={vehicleIcon(pos.heading, pos.online)} />}
          </MapContainer>
        </div>
      )}
      <div style={{ textAlign: 'center', fontSize: '0.7rem', color: 'var(--text-muted)' }}>{tr('Updates every 15 seconds')} · Хөтөч GPS</div>
    </>
  );
}
