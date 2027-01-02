import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Popup, useMap } from 'react-leaflet';
import { LayoutDashboard, LogOut, Maximize2, Search, Tag } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import BaseLayers from '../components/BaseLayers.jsx';
import FitBounds from '../components/FitBounds.jsx';
import HutuchLogo from '../components/HutuchLogo.jsx';
import ThemeSwitch from '../components/ThemeSwitch.jsx';
import LanguageSwitch from '../components/LanguageSwitch.jsx';
import ActingBanner from '../components/ActingBanner.jsx';
import SosAlertBanner from '../components/SosAlertBanner.jsx';
import TrackHistoryModal from '../components/TrackHistoryModal.jsx';
import { GeofenceShapes, PlateLabel, STATUS_COLOR, STATUS_TEXT, VehiclePopup, agoText, vehicleIcon, vehicleLabel, vehicleStatus } from '../components/LiveMap.jsx';
import { deviceApi, geofenceApi, trackingApi } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

const POLL_MS = 10000;
const DEVICES_POLL_MS = 5 * 60 * 1000; // trackers that never sent a position change rarely
const LABELS_KEY = 'hutuch.monitorLabels';
const SYMBOL = { moving: '▲', stopped: 'P', offline: '✕' };
const UB = [47.9188, 106.9176]; // Ulaanbaatar: where the map starts before the first position

const statusOf = (p) => vehicleStatus(p.online, p.speed ?? 0);

// The map measures itself again whenever its box changes (an alarm bar appears, the phone is turned)
function KeepSized() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

// Moves the map to the vehicle picked in the list and opens its window
function GoTo({ target, markers }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    map.setView([target.lat, target.lng], Math.max(map.getZoom(), 15), { animate: false });
    markers.current.get(target.id)?.openPopup();
  }, [target, map, markers]);
  return null;
}

// The fleet screen: the map over the whole window, every vehicle with its plate, and the vehicle list on the right.
// onExit goes back to the ERP; onOpenVehicle opens a vehicle's page there.
export default function FleetMonitor({ onExit, onOpenVehicle }) {
  const { tr } = useT();
  const { organization, logout } = useAuth();
  const [live, setLive] = useState([]);
  const [silent, setSilent] = useState([]); // trackers without any position yet
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [geofences, setGeofences] = useState([]);
  const [fitKey, setFitKey] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'moving' | 'stopped' | 'offline'
  const [target, setTarget] = useState(null);
  const [routeDevice, setRouteDevice] = useState(null);
  const [labels, setLabels] = useState(() => {
    try { return localStorage.getItem(LABELS_KEY) !== 'off'; } catch { return true; }
  });
  const markers = useRef(new Map());

  useEffect(() => {
    let cancelled = false;
    let first = true;
    const load = async () => {
      try {
        const res = await trackingApi.live();
        if (cancelled) return;
        setLive(res.data);
        setFailed(false);
        if (first && res.data.length > 0) {
          first = false;
          setFitKey((k) => k + 1);
        }
      } catch {
        if (!cancelled) setFailed(true); // the last known positions stay on the map
      }
      if (!cancelled) setLoaded(true);
    };
    const loadDevices = () =>
      deviceApi.getAll()
        .then((res) => !cancelled && setSilent(res.data.filter((d) => !Number.isFinite(d.lastPosition?.lat)).map((d) => ({ deviceId: d._id, name: d.name, vehicle: d.vehicle, online: d.online, lastSeenAt: d.lastSeenAt }))))
        .catch(() => {});
    load();
    loadDevices();
    geofenceApi.getAll().then((res) => !cancelled && setGeofences(res.data.filter((g) => g.active))).catch(() => {});
    const timer = setInterval(load, POLL_MS);
    const devicesTimer = setInterval(loadDevices, DEVICES_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      clearInterval(devicesTimer);
    };
  }, []);

  // Sorted by name, not by status: a row does not jump away while someone is about to click it
  const all = useMemo(() => {
    const onMap = new Set(live.map((p) => p.deviceId));
    return [...live, ...silent.filter((d) => !onMap.has(d.deviceId))].sort((a, b) =>
      String(vehicleLabel(a)).localeCompare(String(vehicleLabel(b)), 'mn', { numeric: true })
    );
  }, [live, silent]);

  const count = { all: all.length, moving: 0, stopped: 0, offline: 0 };
  all.forEach((p) => { count[statusOf(p)] += 1; });

  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (p) =>
      (filter === 'all' || statusOf(p) === filter) &&
      (!q || [p.name, p.vehicle?.registrationNumber, p.vehicle?.brand, p.vehicle?.model].some((x) => String(x || '').toLowerCase().includes(q)))
  );
  const onMap = shown.filter((p) => Number.isFinite(p.lat));

  const toggleLabels = () => {
    setLabels(!labels);
    try { localStorage.setItem(LABELS_KEY, labels ? 'off' : 'on'); } catch { /* not remembered */ }
  };

  const chips = [
    ['all', tr('All')],
    ['moving', tr('Moving')],
    ['stopped', tr('Stopped')],
    ['offline', tr('GPS offline')]
  ];

  return (
    <div className="monitor">
      <header className="monitor-bar">
        <HutuchLogo width={130} />
        <strong className="monitor-org">{organization?.name}</strong>
        <div className="monitor-actions">
          <ThemeSwitch />
          <LanguageSwitch />
          <button type="button" className="btn btn-primary btn-sm" onClick={onExit}>
            <LayoutDashboard size={15} /> {tr('ERP system')}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={logout} title={tr('Logout')} aria-label={tr('Logout')}>
            <LogOut size={15} />
          </button>
        </div>
      </header>
      <SosAlertBanner />
      <ActingBanner />

      <div className="monitor-body">
        <div className="monitor-map">
          <MapContainer center={UB} zoom={11} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
            <BaseLayers />
            <KeepSized />
            <FitBounds points={onMap.map((p) => [p.lat, p.lng])} fitKey={fitKey} />
            <GeofenceShapes geofences={geofences} />
            {onMap.map((p) => (
              <Marker
                key={p.deviceId}
                position={[p.lat, p.lng]}
                icon={vehicleIcon(p.heading, p.online, p.speed ?? 0)}
                zIndexOffset={target?.id === p.deviceId ? 1000 : 0}
                ref={(m) => { if (m) markers.current.set(p.deviceId, m); else markers.current.delete(p.deviceId); }}
              >
                {labels && <PlateLabel p={p} />}
                <Popup>
                  <VehiclePopup p={p} onShowRoute={setRouteDevice} onOpenVehicle={onOpenVehicle} />
                </Popup>
              </Marker>
            ))}
            <GoTo target={target} markers={markers} />
          </MapContainer>
        </div>

        <aside className="monitor-list" aria-label={tr('Vehicles')}>
          <div className="monitor-tools">
            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="form-control" style={{ paddingLeft: 32 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Search registration, brand, model...')} aria-label={tr('Search')} />
            </div>
            <div className="monitor-chips">
              {chips.map(([id, label]) => (
                <button key={id} type="button" className={`monitor-chip ${filter === id ? 'active' : ''}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {id !== 'all' && <i style={{ background: STATUS_COLOR[id] }} />}
                  {label} <b>{count[id]}</b>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFitKey((k) => k + 1)}>
                <Maximize2 size={13} /> {tr('Show all on the map')}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" aria-pressed={labels} onClick={toggleLabels}>
                <Tag size={13} /> {labels ? tr('Hide numbers') : tr('Show numbers')}
              </button>
            </div>
            {failed && <div style={{ fontSize: '0.75rem', color: 'var(--text-warning)' }}>{tr('connection problem, retrying')}</div>}
          </div>

          <div className="monitor-rows">
            {shown.map((p) => {
              const st = statusOf(p);
              const located = Number.isFinite(p.lat);
              const model = [p.vehicle?.brand, p.vehicle?.model].filter(Boolean).join(' ');
              return (
                <button
                  key={p.deviceId}
                  type="button"
                  className={`monitor-row ${target?.id === p.deviceId ? 'active' : ''}`}
                  disabled={!located}
                  onClick={() => setTarget({ id: p.deviceId, lat: p.lat, lng: p.lng })}
                >
                  <span className="monitor-dot" style={{ background: STATUS_COLOR[st] }}>
                    <span style={st === 'moving' ? { transform: `rotate(${Math.round(p.heading || 0)}deg)` } : undefined}>{SYMBOL[st]}</span>
                  </span>
                  <span className="monitor-row-main">
                    <strong>{vehicleLabel(p)}</strong>
                    <small>{model || p.name}</small>
                  </span>
                  <span className="monitor-row-side">
                    {st === 'moving' ? <strong>{Math.round(p.speed)} {tr('km/h')}</strong> : <span>{tr(STATUS_TEXT[st])}</span>}
                    <small>{located ? agoText(p.lastSeenAt || p.timestamp, tr) : tr('No position yet')}</small>
                  </span>
                </button>
              );
            })}
            {shown.length === 0 && (
              <p className="monitor-empty">
                {!loaded ? tr('Loading...') : all.length === 0 ? tr('No GPS devices yet. Add them in the ERP system, under GPS Devices.') : tr('No vehicle matches')}
              </p>
            )}
          </div>
        </aside>
      </div>

      {routeDevice && <TrackHistoryModal device={routeDevice} onClose={() => setRouteDevice(null)} />}
    </div>
  );
}
