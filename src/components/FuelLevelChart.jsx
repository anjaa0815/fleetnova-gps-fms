import React from 'react';
import { useT } from '../i18n/LanguageContext.jsx';

// Fuel level over time with refuelling (green) and drain (red) markers. `fuel` is the report's fuelLevel object.
export default function FuelLevelChart({ fuel }) {
  const { tr } = useT();
  if (!fuel?.series?.length) return null;
  const pts = fuel.series.map((p) => ({ t: new Date(p.t).getTime(), v: p.v }));
  const w = 900;
  const h = 240;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const span = t1 - t0 || 1;
  const maxV = Math.max(...pts.map((p) => p.v), fuel.startL, 1);
  const top = Math.ceil(maxV / 10) * 10;
  const x = (t) => padL + ((t - t0) / span) * (w - padL - padR);
  const y = (v) => padT + (1 - v / top) * (h - padT - padB);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f));
  const unit = fuel.unit || 'l';
  const fmt = (t) => new Date(t).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', maxHeight: '300px' }} role="img" aria-label={tr('Fuel level')}>
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={padL} x2={w - padR} y1={y(tk)} y2={y(tk)} stroke="var(--border-subtle)" strokeWidth="1" />
            <text x={padL - 6} y={y(tk) + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">{tk}</text>
          </g>
        ))}
        <text x={padL} y={h - 6} fontSize="10" fill="var(--text-muted)">{fmt(t0)}</text>
        <text x={w - padR} y={h - 6} textAnchor="end" fontSize="10" fill="var(--text-muted)">{fmt(t1)}</text>
        <path d={path} fill="none" stroke="var(--accent-cyan)" strokeWidth="2" />
        {fuel.events.map((e) => {
          // a refuelling is marked where it ends (the full level), a drain where it starts (the level before)
          const cx = x(new Date(e.type === 'refuel' ? e.endT || e.t : e.t).getTime());
          const cy = y(e.type === 'refuel' ? e.to : e.from);
          const color = e.type === 'refuel' ? 'var(--accent-emerald)' : 'var(--accent-rose)';
          return (
            <g key={`${e.type}-${e.t}`}>
              <title>{`${e.type === 'refuel' ? tr('Refuelling') : tr('Fuel drain')} ${e.liters} ${unit} · ${new Date(e.t).toLocaleString()}`}</title>
              <circle cx={cx} cy={cy} r="7" fill={color} stroke="#fff" strokeWidth="2" />
            </g>
          );
        })}
      </svg>
      <div style={{ display: 'flex', gap: '1rem', fontSize: '0.75rem', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
        <span><span style={{ color: 'var(--accent-emerald)' }}>●</span> {tr('Refuelling')}</span>
        <span><span style={{ color: 'var(--accent-rose)' }}>●</span> {tr('Fuel drain')}</span>
        <span>{tr('Events are changes of at least {liters} {unit} while the vehicle stands.', { liters: fuel.thresholdL, unit })}</span>
      </div>
    </div>
  );
}
