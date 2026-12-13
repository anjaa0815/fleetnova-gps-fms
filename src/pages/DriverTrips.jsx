import React, { useCallback, useEffect, useState } from 'react';
import { tripApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';
import Loading from '../components/Loading.jsx';
import EmptyState from '../components/EmptyState.jsx';
import DriverTripCard from '../components/DriverTripCard.jsx';

// All of the driver's own trips, newest first
export default function DriverTrips() {
  const { tr } = useT();
  const [trips, setTrips] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await tripApi.getAll('limit=50&sort=startDate&order=desc');
      setTrips(res.data || []);
    } catch { setTrips([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!trips) return <Loading />;
  const running = trips.some((t) => t.status === 'In Progress');
  if (!trips.length) return <EmptyState title={tr("No trips assigned right now")} />;

  return (
    <div className="driver-home">
      {trips.map((t) => (
        <DriverTripCard
          key={t._id}
          trip={{ ...t, vehicle: t.vehicle ? { registrationNumber: t.vehicle.registrationNumber } : null }}
          canStart={!running}
          onChanged={load}
        />
      ))}
    </div>
  );
}
