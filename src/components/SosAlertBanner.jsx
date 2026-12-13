import React, { useCallback, useEffect, useState } from 'react';
import { Siren, Phone, MapPin, Check } from 'lucide-react';
import { notificationApi, apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

// A red alarm bar on every screen of administrators and fleet managers while a driver's SOS is open
export default function SosAlertBanner() {
  const { tr } = useT();
  const { role } = useAuth();
  const [alarms, setAlarms] = useState([]);
  const allowed = role === 'admin' || role === 'fleet_manager';

  const load = useCallback(async () => {
    try {
      const res = await apiRequest('/notifications/sos');
      setAlarms(res.data || []);
    } catch { /* keep the last list */ }
  }, []);

  useEffect(() => {
    if (!allowed) return undefined;
    load();
    const t = setInterval(load, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [allowed, load]);

  if (!allowed || alarms.length === 0) return null;

  const acknowledge = async (id) => {
    try { await notificationApi.markAsRead(id); } catch { /* ignore */ }
    load();
  };

  return (
    <div className="sos-banner" role="alert">
      {alarms.map((a) => {
        const { lat, lng, phone } = a.params || {};
        const located = Number.isFinite(lat) && Number.isFinite(lng);
        return (
          <div key={a._id} className="sos-banner-row">
            <Siren size={20} />
            <div className="sos-banner-text">
              <strong>{tr("SOS: a driver needs help")}</strong>
              <span>{a.messageKey ? tr(a.messageKey, a.params) : a.message}</span>
              <small>{new Date(a.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small>
            </div>
            <div className="sos-banner-actions">
              {phone && <a className="btn btn-sm" href={`tel:${String(phone).replace(/[^\d+]/g, '')}`}><Phone size={14} /> {tr("Call")}</a>}
              {located && (
                <a className="btn btn-sm" target="_blank" rel="noopener noreferrer" href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}>
                  <MapPin size={14} /> {tr("Location")}
                </a>
              )}
              <button type="button" className="btn btn-sm" onClick={() => acknowledge(a._id)}><Check size={14} /> {tr("Seen")}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
