import React, { useEffect, useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import { organizationApi } from '../services/api.js';
import { setMapTilerKey } from './BaseLayers.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

const msg = (kind) => ({
  padding: '0.7rem 1rem',
  marginBottom: '0.75rem',
  borderRadius: 'var(--radius-md)',
  fontSize: '0.85rem',
  backgroundColor: kind === 'ok' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)',
  color: kind === 'ok' ? 'var(--text-success)' : 'var(--text-danger)'
});

// Organization's own MapTiler API key: unlocks the extra MapTiler base maps on every map.
export default function MapTilerCard() {
  const { tr } = useT();
  const [key, setKey] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    organizationApi
      .get()
      .then((res) => setKey(res.data.settings?.mapTilerKey || ''))
      .catch(() => {});
  }, []);

  if (key === null) return null;

  const save = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const value = key.trim();
      await organizationApi.update({ settings: { mapTilerKey: value } });
      setMapTilerKey(value);
      setFeedback({ kind: 'ok', text: tr('Map settings saved') });
    } catch (err) {
      setFeedback({ kind: 'error', text: tr(err.message || 'Failed to save the settings') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <h3 className="card-title" style={{ marginBottom: '0.5rem' }}>
        <MapIcon size={18} color="var(--accent-cyan)" /> {tr('Map (MapTiler)')}
      </h3>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
        {tr('Add a free MapTiler API key (cloud.maptiler.com) to get the MapTiler street, satellite and outdoor maps in the map layer switcher. Leave it empty to use the free maps only.')}
      </p>

      {feedback && <div style={msg(feedback.kind)}>{feedback.text}</div>}

      <div className="form-group" style={{ maxWidth: '420px' }}>
        <label className="form-label">{tr('MapTiler API key')}</label>
        <input type="text" className="form-control" maxLength={64} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? tr('Saving Changes...') : tr('Save Changes')}
        </button>
      </div>
    </div>
  );
}
