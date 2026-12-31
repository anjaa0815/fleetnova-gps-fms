import React, { useEffect, useState } from 'react';
import { CalendarClock, Send } from 'lucide-react';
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

// Scheduled GPS report by email: on or off, daily or weekly, and who gets it (empty = every administrator).
export default function AutoReportCard() {
  const { tr } = useT();
  const [form, setForm] = useState(null); // { enabled, frequency, recipients: text }
  const [idleFuelLph, setIdleFuelLph] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    organizationApi
      .get()
      .then((res) => {
        const r = res.data.settings?.report || {};
        setForm({ enabled: Boolean(r.enabled), frequency: r.frequency || 'weekly', recipients: (r.recipients || []).join(', ') });
        setIdleFuelLph(res.data.settings?.idleFuelLph ? String(res.data.settings.idleFuelLph) : '');
      })
      .catch(() => {});
  }, []);

  if (!form) return null;

  const body = () => ({
    settings: {
      report: { enabled: form.enabled, frequency: form.frequency, recipients: form.recipients },
      idleFuelLph: Number(idleFuelLph) || 0
    }
  });

  const save = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await organizationApi.update(body());
      setFeedback({ kind: 'ok', text: tr('Report settings saved') });
    } catch (err) {
      setFeedback({ kind: 'error', text: tr(err.message || 'Failed to save report settings') });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      // the test uses the saved frequency, so save first
      await organizationApi.update(body());
      const res = await organizationApi.sendTestReport();
      setFeedback({ kind: 'ok', text: tr(res.message) });
    } catch (err) {
      setFeedback({ kind: 'error', text: tr(err.message || 'Failed to send the test report') });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="card">
      <h3 className="card-title" style={{ marginBottom: '0.5rem' }}>
        <CalendarClock size={18} color="var(--accent-cyan)" /> {tr('Scheduled GPS report (email)')}
      </h3>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
        {tr('Every morning at 08:00 (daily) or on Monday (weekly) the distance, idling, speeding and driving scores of the period that just ended are emailed.')}
      </p>

      {feedback && <div style={msg(feedback.kind)}>{feedback.text}</div>}

      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.9rem', marginBottom: '1rem' }}>
        <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
        {tr('Send the report by email')}
      </label>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
        <div className="form-group">
          <label className="form-label">{tr('How often')}</label>
          <select className="form-control" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
            <option value="daily">{tr('Every day (yesterday)')}</option>
            <option value="weekly">{tr('Every Monday (last week)')}</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">{tr('Recipients (comma separated, empty = all administrators)')}</label>
          <input className="form-control" placeholder="boss@example.com, manager@example.com" value={form.recipients} onChange={(e) => setForm({ ...form, recipients: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="form-label">{tr('Idling fuel use, litres per hour (0 = default 2)')}</label>
          <input type="number" min="0" max="50" step="0.1" className="form-control" value={idleFuelLph} onChange={(e) => setIdleFuelLph(e.target.value)} />
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
        <button className="btn btn-secondary" onClick={sendTest} disabled={testing || saving}>
          <Send size={14} /> {testing ? tr('Sending...') : tr('Send a test report to me')}
        </button>
        <button className="btn btn-primary" onClick={save} disabled={saving || testing}>
          {saving ? tr('Saving Changes...') : tr('Save Changes')}
        </button>
      </div>
    </div>
  );
}
