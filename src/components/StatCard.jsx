import React from 'react';
import { tint } from '../utils/theme.js';

// onIconClick: the icon becomes a button (iconTitle says what it does)
export default function StatCard({ title, value, subtext, icon: Icon, color = 'var(--primary)', onIconClick, iconTitle }) {
  return (
    <div className="stat-card">
      <div>
        <div className="stat-label">{title}</div>
        <div className="stat-value">{value}</div>
        {subtext && <div className="stat-subtext">{subtext}</div>}
      </div>
      {Icon && (
        <div
          className="stat-icon-wrapper"
          {...(onIconClick
            ? { role: 'button', tabIndex: 0, title: iconTitle, 'aria-label': iconTitle, onClick: onIconClick, onKeyDown: (e) => (e.key === 'Enter' || e.key === ' ') && onIconClick() }
            : {})}
          style={{
            backgroundColor: tint(color, 9),
            color: color,
            border: `1px solid ${tint(color, 19)}`,
            ...(onIconClick ? { cursor: 'pointer' } : {})
          }}
        >
          <Icon size={24} />
        </div>
      )}
    </div>
  );
}
