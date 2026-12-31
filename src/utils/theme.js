import { useSyncExternalStore } from 'react';

// Colour theme of the whole app: 'light' (default, easier on the eyes in daylight) or 'dark'.
// The colours are CSS variables in index.css; `data-theme="dark"` on <html> selects the dark set.
// public/theme.js applies the saved choice before the first paint with the same storage key.
const STORAGE_KEY = 'hutuch.theme';
const BAR_COLOR = { light: '#ffffff', dark: '#0a0d14' }; // the phone's status bar
const listeners = new Set();

function readSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

let theme = readSaved();

function apply() {
  const root = document.documentElement;
  if (theme === 'dark') root.dataset.theme = 'dark';
  else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
}
apply();

export function setTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light';
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // not remembered
  }
  apply();
  listeners.forEach((fn) => fn());
}

// Another tab changed the theme
window.addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY) return;
  theme = readSaved();
  apply();
  listeners.forEach((fn) => fn());
});

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useTheme = () => useSyncExternalStore(subscribe, () => theme);

// A see-through tint of a colour (also of a CSS variable, where appending hex digits does not work)
export const tint = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
