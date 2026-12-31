import React, { useEffect, useState } from 'react';
import { Route } from 'lucide-react';
import { organizationApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';

const msg = (kind) => ({
  padding: '0.7rem 1rem',
  marginBottom: '0.75rem',
  borderRadius: 'var(--radius-md)',
  fontSize: '0.85rem',
  backgroundColor: kind === 'ok' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)',
  color: kind === 'ok' ? 'var(--text-success)' : 'var(--text-danger)'
});

// Organization switch for trips that start and complete by themselves from the vehicle's GPS position.
export default function AutoTripCard() {
  const { tr } = useT();
  const [form, setForm] = useState(null); // { enabled, radiusM }
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    organizationApi
      .get()
      .then((res) => {
        const a = res.data.settings?.autoTrip || {};
        setForm({ enabled: Boolean(a.enabled), radiusM: String(a.radiusM || 300) });
      })
      .catch(() => {});
  }, []);

  if (!form) return null;

  const save = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await organizationApi.update({ settings: { autoTrip: { enabled: form.enabled, radiusM: Number(form.radiusM) } } });
      setFeedback({ kind: 'ok', text: tr('Automatic trip settings saved') });
    } catch (err) {
      setFeedback({ kind: 'error', text: tr(err.message || 'Failed to save the settings') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <h3 className="card-title" style={{ marginBottom: '0.5rem' }}>
        <Route size={18} color="var(--accent-cyan)" /> {tr('Automatic trips (by GPS)')}
      </h3>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
        {tr('A scheduled trip starts when its vehicle has been at the departure place and then leaves it, and completes when the vehicle arrives at the destination. The places are the trip’s geofences, or a circle around the map points of the trip. Trips can opt out one by one.')}
      </p>

      {feedback && <div style={msg(feedback.kind)}>{feedback.text}</div>}

      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.9rem', marginBottom: '1rem' }}>
        <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
        {tr('Start and complete trips automatically')}
      </label>

      <div className="form-group" style={{ maxWidth: '320px' }}>
        <label className="form-label">{tr('Radius around a map point, metres (50 - 5000)')}</label>
        <input type="number" min="50" max="5000" step="10" className="form-control" value={form.radiusM} onChange={(e) => setForm({ ...form, radiusM: e.target.value })} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? tr('Saving Changes...') : tr('Save Changes')}
        </button>
      </div>
    </div>
  );
}
