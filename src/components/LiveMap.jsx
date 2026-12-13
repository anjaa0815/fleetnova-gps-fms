import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapContainer, Marker, Popup, Circle, Polygon } from 'react-leaflet';
import { Maximize2, Minimize2 } from 'lucide-react';
import BaseLayers, { ResizeOn } from './BaseLayers.jsx';
import 'leaflet/dist/leaflet.css';
import { useT } from '../i18n/LanguageContext.jsx';
import L from 'leaflet';
import FitBounds from './FitBounds.jsx';
import { trackingApi, geofenceApi } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

const POLL_MS = 10000;

// Arrow marker rotated by the vehicle heading; grey when the tracker is offline
export const vehicleIcon = (heading, online) =>
  new L.DivIcon({
    className: 'custom-vehicle-marker',
    html: `<div style="width:30px;height:30px;border-radius:50%;background:${online ? '#10b981' : '#64748b'};border:3px solid white;box-shadow:0 0 10px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;">
      <div style="transform:rotate(${Math.round(heading || 0)}deg);color:white;font-size:14px;line-height:1;">▲</div></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15]
  });

const demoIcon = new L.DivIcon({
  className: 'custom-vehicle-marker',
  html: `<div style="background-color:#f59e0b;width:28px;height:28px;border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;box-shadow:0 0 10px rgba(0,0,0,0.5);color:white;font-size:14px;">🚗</div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
  popupAnchor: [0, -14]
});

// Live positions of the organization's trackers. When no tracker has reported yet, the map shows
// the vehicles at placeholder positions so the page is not empty (clearly labelled as demo).
export default function LiveMap({ vehicles = [], onShowRoute }) {
  const { tr } = useT();
  const { role } = useAuth();
  const canTrack = role === 'admin' || role === 'fleet_manager'; // drivers are not allowed to read live positions
  const [live, setLive] = useState([]);
  const [geofences, setGeofences] = useState([]);
  const [fitKey, setFitKey] = useState(0);
  const [full, setFull] = useState(false); // full screen map

  useEffect(() => {
    if (!canTrack) return undefined;
    let cancelled = false;
    let first = true;
    const load = async () => {
      try {
        const res = await trackingApi.live();
        if (cancelled || !res.success) return;
        setLive(res.data);
        if (first && res.data.length > 0) {
          first = false;
          setFitKey((k) => k + 1);
        }
      } catch {
        // keep the last known positions on a transient error
      }
    };
    load();
    geofenceApi.getAll().then((res) => !cancelled && res.success && setGeofences(res.data.filter((g) => g.active))).catch(() => {});
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [canTrack]);

  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  const hasLive = live.length > 0;
  const onlineCount = live.filter((p) => p.online).length;

  // Улаанбаатар хотын төв координат (эхлэлийн төв)
  const defaultPosition = [47.9188, 106.9176];

  const demoVehicles = useMemo(
    () =>
      vehicles.map((v, index) => ({
        ...v,
        lat: 47.9188 + index * 0.012 - 0.01,
        lng: 106.9176 + index * 0.015 - 0.01
      })),
    [vehicles]
  );

  const fitPoints = hasLive ? live.map((p) => [p.lat, p.lng]) : [];
  const statusColor = hasLive ? (onlineCount > 0 ? 'text-emerald-400' : 'text-slate-400') : 'text-amber-400';

  const card = (
    <div
      className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg p-4 mb-6"
      style={full ? { position: 'fixed', inset: 0, zIndex: 5000, margin: 0, background: 'var(--bg-primary)', padding: '1rem', borderRadius: 0, display: 'flex', flexDirection: 'column' } : undefined}
    >
      <div className="flex justify-between items-center mb-3">
        <div>
          <h2 className="text-lg font-semibold text-white">{tr('Live GPS tracking map')}</h2>
          <p className="text-xs text-slate-400">{tr('Vehicles currently active in road traffic')}</p>
        </div>
        <div className="flex items-center space-x-2">
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem', display: 'inline-flex', gap: '0.3rem', alignItems: 'center' }}
            onClick={() => setFull((f) => !f)}
            title={full ? tr('Exit full screen (Esc)') : tr('Full screen')}
          >
            {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {full ? tr('Exit full screen (Esc)') : tr('Full screen')}
          </button>
          <span className="flex h-3 w-3 relative">
            {onlineCount > 0 && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>}
            <span className={`relative inline-flex rounded-full h-3 w-3 ${hasLive ? (onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-500') : 'bg-amber-500'}`}></span>
          </span>
          <span className={`text-xs font-medium ${statusColor}`}>
            {hasLive
              ? tr('{online} of {total} trackers online', { online: onlineCount, total: live.length })
              : tr('Demo position (no GPS device connected)')}
          </span>
        </div>
      </div>

      <div style={{ height: full ? undefined : '420px', flex: full ? 1 : undefined, width: '100%', borderRadius: '0.75rem', overflow: 'hidden' }}>
        <MapContainer center={defaultPosition} zoom={12} style={{ height: '100%', width: '100%' }} scrollWheelZoom={true}>
          <BaseLayers />
          <ResizeOn dep={full} />
          <FitBounds points={fitPoints} fitKey={fitKey} />

          {geofences.map((g) =>
            g.shape === 'circle' && g.center ? (
              <Circle key={g._id} center={[g.center.lat, g.center.lng]} radius={g.radiusM} pathOptions={{ color: g.color, fillOpacity: 0.12, weight: 2 }} />
            ) : g.polygon ? (
              <Polygon key={g._id} positions={g.polygon} pathOptions={{ color: g.color, fillOpacity: 0.12, weight: 2 }} />
            ) : null
          )}

          {hasLive &&
            live.map((p) => (
              <Marker key={p.deviceId} position={[p.lat, p.lng]} icon={vehicleIcon(p.heading, p.online)}>
                <Popup>
                  <div className="text-slate-900 text-xs">
                    <p className="font-bold text-sm mb-1">{p.vehicle?.registrationNumber || p.name}</p>
                    {p.vehicle && <p><b>{tr('Model:')}</b> {[p.vehicle.brand, p.vehicle.model].filter(Boolean).join(' ')}</p>}
                    <p><b>{tr('Speed:')}</b> {p.speed ?? 0} {tr('km/h')}</p>
                    {p.ignition !== null && p.ignition !== undefined && (
                      <p><b>{tr('Ignition:')}</b> {p.ignition ? tr('On') : tr('Off')}</p>
                    )}
                    {(p.sensors || []).filter((x) => x.value !== null).map((x) => (
                      <p key={x.ioId}><b>{x.name}:</b> {x.value} {x.unit}</p>
                    ))}
                    <p><b>{tr('Last update:')}</b> {p.timestamp ? new Date(p.timestamp).toLocaleString() : '—'}</p>
                    {onShowRoute && (
                      <p style={{ marginTop: '0.4rem' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onShowRoute({ _id: p.deviceId, name: p.vehicle?.registrationNumber || p.name })}
                        >
                          {tr('Show travelled route')}
                        </button>
                      </p>
                    )}
                    <p><b>{tr('Status:')}</b> <span className={p.online ? 'text-emerald-600 font-semibold' : 'text-slate-500 font-semibold'}>{p.online ? tr('Online') : tr('Offline')}</span></p>
                  </div>
                </Popup>
              </Marker>
            ))}

          {!hasLive &&
            demoVehicles.map((vehicle, idx) => (
              <Marker key={vehicle.id || vehicle._id || idx} position={[vehicle.lat, vehicle.lng]} icon={demoIcon}>
                <Popup>
                  <div className="text-slate-900 text-xs">
                    <p className="font-bold text-sm mb-1">{vehicle.registrationNumber || vehicle.plateNumber || vehicle.name || tr('Vehicle')}</p>
                    <p><b>{tr('Model:')}</b> {[vehicle.brand, vehicle.model].filter(Boolean).join(' ') || vehicle.vehicleType || tr('Unknown')}</p>
                    <p><b>{tr('Driver:')}</b> {vehicle.assignedDriver?.name || tr('Unassigned')}</p>
                    <p><b>{tr('Status:')}</b> {tr(vehicle.status || 'Active')}</p>
                  </div>
                </Popup>
              </Marker>
            ))}
        </MapContainer>
      </div>
    </div>
  );

  // Full screen is drawn on <body> so no parent layout or stacking context can cover it.
  return full ? createPortal(card, document.body) : card;
}
