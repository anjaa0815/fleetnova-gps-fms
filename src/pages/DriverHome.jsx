import React, { useCallback, useEffect, useState } from 'react';
import { Truck, Phone, AlertTriangle, Signal, SignalZero, Gauge } from 'lucide-react';
import { driverAppApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';
import Loading from '../components/Loading.jsx';
import DriverTripCard from '../components/DriverTripCard.jsx';
import PhoneTrackingCard from '../components/PhoneTrackingCard.jsx';

// The driver's phone home screen: the running trip first, then what is next, then what was done.
export default function DriverHome({ onNavigate }) {
  const { tr } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await driverAppApi.home();
      setData(res.data);
      setError('');
    } catch (err) {
      setError(tr(err?.message || 'Could not load'));
    }
  }, [tr]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  if (!data && !error) return <Loading />;
  if (!data) return <div className="card driver-error">{error}</div>;

  if (!data.linked) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '2rem 1rem' }}>
        <AlertTriangle size={32} color="var(--accent-amber)" />
        <h3 style={{ margin: '0.75rem 0 0.35rem' }}>{tr("Your login is not linked to a driver profile")}</h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          {tr("Ask your manager to add you in Drivers with the same email as your login.")}
        </p>
      </div>
    );
  }

  const { driver, vehicle, activeTrip, upcomingTrips, recentTrips, position, dispatcherPhone } = data;
  const first = (driver.name || '').split(' ')[0];

  return (
    <div className="driver-home">
      <div>
        <h2 style={{ fontSize: '1.3rem' }}>{tr("Hello")}, {first} 👋</h2>
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
          {activeTrip ? tr("You are on a trip") : upcomingTrips.length ? tr("Your next trip is ready") : tr("No trips assigned right now")}
        </div>
      </div>

      {driver.licenseDaysLeft !== null && driver.licenseDaysLeft <= 30 && (
        <div className="card" style={{ borderColor: 'rgba(245,158,11,0.5)', background: 'rgba(245,158,11,0.08)', display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
          <AlertTriangle size={18} color="var(--accent-amber)" />
          <span style={{ fontSize: '0.85rem' }}>
            {driver.licenseDaysLeft < 0 ? tr("Your driving licence has expired") : tr("Your driving licence expires in {n} days", { n: driver.licenseDaysLeft })}
          </span>
        </div>
      )}

      {vehicle && (
        <div className="card driver-vehicle">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Truck size={20} color="var(--accent-cyan)" />
            <div>
              <div style={{ fontWeight: 700 }}>{vehicle.registrationNumber}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{vehicle.type ? tr(vehicle.type) : ''}</div>
            </div>
          </div>
          <div style={{ textAlign: 'right', fontSize: '0.8rem' }}>
            {position ? (
              <>
                <div style={{ color: position.online ? 'var(--accent-emerald)' : 'var(--accent-amber)', display: 'flex', gap: '0.3rem', alignItems: 'center', justifyContent: 'flex-end' }}>
                  {position.online ? <Signal size={14} /> : <SignalZero size={14} />} {position.online ? tr("GPS online") : tr("GPS offline")}
                </div>
                <div style={{ color: 'var(--text-secondary)' }}><Gauge size={12} /> {position.speed} {tr('km/h')} · {new Date(position.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
              </>
            ) : (
              <div style={{ color: 'var(--text-muted)' }}>{tr("No GPS data yet")}</div>
            )}
          </div>
        </div>
      )}

      {activeTrip && data.phoneTracking && <PhoneTrackingCard />}

      {activeTrip && <DriverTripCard trip={activeTrip} onChanged={load} />}

      {!activeTrip && upcomingTrips[0] && (
        <>
          <div className="driver-section-title">{tr("Next trip")}</div>
          <DriverTripCard trip={upcomingTrips[0]} onChanged={load} />
        </>
      )}

      {upcomingTrips.length > (activeTrip ? 0 : 1) && (
        <>
          <div className="driver-section-title">{tr("Upcoming")}</div>
          {upcomingTrips.slice(activeTrip ? 0 : 1).map((t) => (
            <DriverTripCard key={t._id} trip={t} canStart={!activeTrip} onChanged={load} />
          ))}
        </>
      )}

      {recentTrips.length > 0 && (
        <>
          <div className="driver-section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{tr("Recent trips")}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('trips')}>{tr("All my trips")}</button>
          </div>
          {recentTrips.slice(0, 2).map((t) => <DriverTripCard key={t._id} trip={t} compact />)}
        </>
      )}

      {dispatcherPhone && (
        <a className="btn btn-secondary driver-btn" href={`tel:${dispatcherPhone.replace(/[^\d+]/g, '')}`}>
          <Phone size={18} /> {tr("Call dispatcher")}
        </a>
      )}
    </div>
  );
}
