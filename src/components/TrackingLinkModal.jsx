import React, { useState } from 'react';
import { Copy, Send, RefreshCw, Link2Off, Check } from 'lucide-react';
import Modal from './Modal.jsx';
import { tripApi } from '../services/api.js';
import { useT } from '../i18n/LanguageContext.jsx';

const note = (kind) => ({
  padding: '0.6rem 0.9rem',
  marginBottom: '0.75rem',
  borderRadius: 'var(--radius-md)',
  fontSize: '0.85rem',
  backgroundColor: kind === 'ok' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)',
  color: kind === 'ok' ? 'var(--text-success)' : 'var(--text-danger)'
});

const urlFor = (token) => (token ? `${window.location.origin}/track/${token}` : '');

// The link the consignee opens (no sign-in) to see where the vehicle is while the trip runs.
export default function TrackingLinkModal({ trip, onClose, onChanged }) {
  const { tr } = useT();
  const [form, setForm] = useState({
    consigneeName: trip.consigneeName || '',
    consigneePhone: trip.consigneePhone || '',
    consigneeEmail: trip.consigneeEmail || ''
  });
  const [url, setUrl] = useState(urlFor(trip.trackingToken));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [copied, setCopied] = useState(false);

  const run = async (fn, okText) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fn();
      if (okText) setFeedback({ kind: 'ok', text: okText(res) });
      onChanged?.();
      return res;
    } catch (err) {
      setFeedback({ kind: 'error', text: tr(err.message || 'Something went wrong') });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const create = (renew = false) =>
    run(
      () => tripApi.createTrackingLink(trip._id, { ...form, renew }),
      () => tr('Tracking link is ready')
    ).then((res) => res && setUrl(res.data.url));

  const revoke = () =>
    run(
      () => tripApi.revokeTrackingLink(trip._id),
      () => tr('The link was switched off')
    ).then((res) => res && setUrl(''));

  const send = async (channels) => {
    // the contact details are saved first so what is sent is what is shown
    const saved = await run(() => tripApi.createTrackingLink(trip._id, form));
    if (!saved) return;
    setUrl(saved.data.url);
    run(
      () => tripApi.sendTrackingLink(trip._id, channels),
      (res) => res.data.map((r) => `${r.channel === 'sms' ? 'SMS' : 'Email'}: ${r.status === 'queued' ? tr('queued for sending') : tr(r.error || r.status)}`).join(' · ')
    );
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setFeedback({ kind: 'error', text: tr('Could not copy: select the link and copy it by hand') });
    }
  };

  const input = (key, label, type = 'text', props = {}) => (
    <div className="form-group">
      <label className="form-label">{label}</label>
      <input type={type} className="form-control" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );

  return (
    <Modal isOpen onClose={onClose} title={`${tr('Tracking link for the consignee')}: ${trip.tripId}`} maxWidth="560px">
      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
        {tr('The consignee opens this link (no sign-in) and sees where the vehicle is while the trip is running, the route driven so far and the estimated arrival. The driver, costs and notes are never shown. Switch the link off any time.')}
      </p>

      {feedback && <div style={note(feedback.kind)}>{feedback.text}</div>}

      {input('consigneeName', tr('Consignee name'), 'text', { maxLength: 80 })}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
        {input('consigneePhone', tr('Consignee phone'), 'tel', { maxLength: 30 })}
        {input('consigneeEmail', tr('Consignee email'), 'email', { maxLength: 200 })}
      </div>

      {url ? (
        <>
          <div className="form-group">
            <label className="form-label">{tr('Link')}</label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input className="form-control" readOnly value={url} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn-secondary" onClick={copy} title={tr('Copy')}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || !form.consigneePhone} onClick={() => send(['sms'])}>
              <Send size={13} /> {tr('Send by SMS')}
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || !form.consigneeEmail} onClick={() => send(['email'])}>
              <Send size={13} /> {tr('Send by email')}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => create(false)}>
              {tr('Save contact details')}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => window.confirm(tr('The old link stops working. Make a new one?')) && create(true)}>
              <RefreshCw size={13} /> {tr('New link')}
            </button>
            <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={revoke}>
              <Link2Off size={13} /> {tr('Switch off')}
            </button>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => create(false)}>
            {tr('Create tracking link')}
          </button>
        </div>
      )}
    </Modal>
  );
}
