import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Polyline, CircleMarker, Tooltip } from 'react-leaflet';
import { Play, Pause } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import BaseLayers from './BaseLayers.jsx';
import Modal from './Modal.jsx';
import Loading from './Loading.jsx';
import FitBounds from './FitBounds.jsx';
import { trackingApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

const RANGES = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '1h', hours: 1, label: 'Last hour' },
  { id: '6h', hours: 6, label: 'Last 6 hours' },
  { id: '24h', hours: 24, label: 'Last 24 hours' },
  { id: '7d', hours: 24 * 7, label: 'Last 7 days' },
  { id: 'custom', label: 'Custom' }
];

const STOP_SPEED = 3; // km/h
const STOP_MIN_MS = 5 * 60 * 1000;
const speedColor = (v) => (v > 70 ? '#ef4444' : v > 40 ? '#f59e0b' : '#10b981');

// The route cut into pieces of one colour each (by speed), so the map shows where the vehicle drove fast.
function colouredSegments(points) {
  const out = [];
  for (let i = 1; i < points.length; i += 1) {
    const color = speedColor(points[i].speed || 0);
    const last = out[out.length - 1];
    if (last && last.color === color) last.positions.push([points[i].lat, points[i].lng]);
    else out.push({ color, positions: [[points[i - 1].lat, points[i - 1].lng], [points[i].lat, points[i].lng]] });
  }
  return out;
}

// Places where the vehicle stood still for at least five minutes.
function findStops(points) {
  const stops = [];
  let from = null;
  const close = (endIdx) => {
    if (from === null) return;
    const a = points[from];
    const b = points[endIdx];
    const ms = new Date(b.timestamp) - new Date(a.timestamp);
    if (ms >= STOP_MIN_MS) stops.push({ lat: a.lat, lng: a.lng, from: a.timestamp, minutes: Math.round(ms / 60000) });
    from = null;
  };
  points.forEach((p, i) => {
    if ((p.speed || 0) <= STOP_SPEED) {
      if (from === null) from = i;
    } else close(i - 1);
  });
  close(points.length - 1);
  return stops;
}

// Route playback for one tracker: the travelled path, distance and start/end time
export default function TrackHistoryModal({ device, onClose }) {
  const { tr } = useT();
  const [range, setRange] = useState('today');
  const [custom, setCustom] = useState(() => ({ from: toLocalInput(startOfDay(new Date())), to: toLocalInput(new Date()) }));
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!device) return undefined;
    let cancelled = false;
    let to = new Date();
    let from;
    if (range === 'today') from = startOfDay(to);
    else if (range === 'yesterday') {
      to = startOfDay(to);
      from = new Date(to.getTime() - 24 * 3600 * 1000);
    } else if (range === 'custom') {
      from = new Date(custom.from);
      to = new Date(custom.to);
    } else from = new Date(to.getTime() - RANGES.find((r) => r.id === range).hours * 3600 * 1000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      setError(tr('Invalid time range'));
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    setError(null);
    trackingApi
      .history(new URLSearchParams({ deviceId: device._id, from: from.toISOString(), to: to.toISOString(), limit: '5000' }).toString())
      .then((res) => {
        if (!cancelled) {
          setData(res.data);
          setCursor(0);
          setPlaying(false);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(tr(err.message || 'Failed to load route history'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [device, range, range === 'custom' ? custom.from : '', range === 'custom' ? custom.to : '']);

  const path = useMemo(() => (data ? data.points.map((p) => [p.lat, p.lng]) : []), [data]);
  const segments = useMemo(() => (data ? colouredSegments(data.points) : []), [data]);
  const stops = useMemo(() => (data ? findStops(data.points) : []), [data]);
  const at = data?.points[Math.min(cursor, (data?.points.length || 1) - 1)];
  const timer = useRef(null);
  useEffect(() => {
    if (!playing || !data) return undefined;
    timer.current = setInterval(() => {
      setCursor((c) => {
        if (c >= data.points.length - 1) {
          setPlaying(false);
          return c;
        }
        return c + Math.max(1, Math.round(data.points.length / 200));
      });
    }, 60);
    return () => clearInterval(timer.current);
  }, [playing, data]);
  const first = data?.points[0];
  const last = data?.points[data.points.length - 1];

  return (
    <Modal isOpen={Boolean(device)} onClose={onClose} title={`${tr('Route history')}: ${device?.name || ''}`} maxWidth="900px">
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {RANGES.map((r) => (
          <button
            key={r.id}
            className={`btn btn-sm ${range === r.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setRange(r.id)}
          >
            {tr(r.label)}
          </button>
        ))}
      </div>

      {range === 'custom' && (
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem', alignItems: 'center', fontSize: '0.85rem' }}>
          <label>{tr('From')}: <input type="datetime-local" className="form-control" style={{ display: 'inline-block', width: 'auto' }} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label>
          <label>{tr('To')}: <input type="datetime-local" className="form-control" style={{ display: 'inline-block', width: 'auto' }} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label>
        </div>
      )}

      {error && (
        <div style={{ padding: '0.75rem 1rem', marginBottom: '1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'rgba(244, 63, 94, 0.15)', color: 'var(--text-danger)', fontSize: '0.85rem' }}>
          {error}
        </div>
      )}

      {loading ? (
        <Loading message={tr('Loading route history...')} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', fontSize: '0.85rem', marginBottom: '0.75rem', color: 'var(--text-secondary)' }}>
            <span><strong style={{ color: 'var(--text-primary)' }}>{data?.distanceKm ?? 0} {tr('km')}</strong> {tr('travelled')}</span>
            <span><strong style={{ color: 'var(--text-primary)' }}>{data?.totalPoints ?? 0}</strong> {tr('GPS points')}</span>
            {first && <span>{tr('From')}: {new Date(first.timestamp).toLocaleString()}</span>}
            {last && <span>{tr('To')}: {new Date(last.timestamp).toLocaleString()}</span>}
          </div>

          {path.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              {tr('No GPS points in this period.')}
            </div>
          ) : (
            <div style={{ height: '440px', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
              <MapContainer center={path[0]} zoom={12} style={{ height: '100%', width: '100%' }} scrollWheelZoom={true}>
                <BaseLayers />
                <FitBounds points={path} fitKey={`${device._id}-${range}-${path.length}`} />
                {segments.map((seg, i) => (
                  <Polyline key={i} positions={seg.positions} pathOptions={{ color: seg.color, weight: 5, opacity: 0.9 }} />
                ))}
                {stops.map((st, i) => (
                  <CircleMarker key={`s${i}`} center={[st.lat, st.lng]} radius={7} pathOptions={{ color: '#fff', weight: 2, fillColor: '#6366f1', fillOpacity: 1 }}>
                    <Tooltip>{tr('Stopped {min} min', { min: st.minutes })} · {new Date(st.from).toLocaleString()}</Tooltip>
                  </CircleMarker>
                ))}
                {at && (
                  <CircleMarker center={[at.lat, at.lng]} radius={9} pathOptions={{ color: '#111827', weight: 3, fillColor: '#fff', fillOpacity: 1 }}>
                    <Tooltip permanent direction="top">{new Date(at.timestamp).toLocaleTimeString()} · {at.speed ?? 0} {tr('km/h')}</Tooltip>
                  </CircleMarker>
                )}
                <CircleMarker center={path[0]} radius={8} pathOptions={{ color: '#fff', fillColor: '#10b981', fillOpacity: 1 }}>
                  <Tooltip>{tr('Start')}</Tooltip>
                </CircleMarker>
                <CircleMarker center={path[path.length - 1]} radius={8} pathOptions={{ color: '#fff', fillColor: '#ef4444', fillOpacity: 1 }}>
                  <Tooltip>{tr('End')}</Tooltip>
                </CircleMarker>
              </MapContainer>
            </div>
          )}

          {path.length > 1 && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.75rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    if (cursor >= path.length - 1) setCursor(0);
                    setPlaying((v) => !v);
                  }}
                  title={playing ? tr('Pause') : tr('Play the route')}
                >
                  {playing ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <input type="range" min="0" max={path.length - 1} value={Math.min(cursor, path.length - 1)} onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }} style={{ flex: 1 }} />
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', minWidth: '10rem', textAlign: 'right' }}>
                  {at ? new Date(at.timestamp).toLocaleString() : ''}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.6rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                <span><span style={{ color: '#10b981' }}>●</span> {tr('up to 40 km/h')}</span>
                <span><span style={{ color: '#f59e0b' }}>●</span> {tr('40 - 70 km/h')}</span>
                <span><span style={{ color: '#ef4444' }}>●</span> {tr('over 70 km/h')}</span>
                <span><span style={{ color: '#6366f1' }}>●</span> {tr('Stop (5+ min)')}: {stops.length}</span>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
