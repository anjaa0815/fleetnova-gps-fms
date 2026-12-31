import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useT } from '../i18n/LanguageContext.jsx';
import { setTheme, useTheme } from '../utils/theme.js';

export default function ThemeSwitch({ style }) {
  const { tr } = useT();
  const dark = useTheme() === 'dark';
  const label = dark ? tr('Switch to the light screen') : tr('Switch to the dark screen');

  return (
    <button type="button" className="btn btn-secondary btn-sm theme-switch" onClick={() => setTheme(dark ? 'light' : 'dark')} title={label} aria-label={label} style={style}>
      {dark ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}
