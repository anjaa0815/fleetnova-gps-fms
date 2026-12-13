import React from 'react';
import { LayoutDashboard, Truck, Navigation, Bell, Menu, Building2, CreditCard, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

// Thumb-reach tab bar for phones and tablets in portrait (shown by CSS up to 820 px wide).
// "More" opens the full menu drawer.
export default function BottomNav({ currentTab, onSelectTab, onOpenMenu }) {
  const { tr } = useT();
  const { user } = useAuth();
  const role = user?.role || 'driver';

  const items = role === 'driver'
    ? [
        { id: 'dashboard', label: tr("My day"), icon: LayoutDashboard },
        { id: 'trips', label: tr("Trips"), icon: Navigation },
        { id: 'profile', label: tr("Profile"), icon: UserCheck }
      ]
    : role === 'super_admin'
    ? [
        { id: 'organizations', label: tr("Orgs"), icon: Building2 },
        { id: 'platform-invoices', label: tr("Bills"), icon: CreditCard }
      ]
    : [
        { id: 'dashboard', label: tr("Home"), icon: LayoutDashboard },
        { id: 'vehicles', label: tr("Fleet"), icon: Truck },
        { id: 'trips', label: tr("Trips"), icon: Navigation },
        { id: 'notifications', label: tr("Alerts"), icon: Bell }
      ];

  return (
    <nav className="bottom-nav" aria-label={tr("Main navigation")}>
      {items.map((item) => {
        const Icon = item.icon;
        const active = currentTab === item.id || (item.id === 'vehicles' && currentTab === 'vehicle-details');
        return (
          <button
            key={item.id}
            type="button"
            className={`bottom-nav-item ${active ? 'active' : ''}`}
            onClick={() => onSelectTab(item.id)}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={21} />
            <span>{item.label}</span>
          </button>
        );
      })}
      <button type="button" className="bottom-nav-item" onClick={onOpenMenu}>
        <Menu size={21} />
        <span>{tr("More")}</span>
      </button>
    </nav>
  );
}
