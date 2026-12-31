import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './utils/theme.js'; // applies the saved colour theme
import App from './App.jsx';
import { LanguageProvider } from './i18n/LanguageContext.jsx';
// Fonts are bundled (not loaded from Google Fonts), so they work offline and in print, and cover all Mongolian letters
import '@fontsource-variable/inter/wght.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>
);

// Installable app: the service worker caches only the app shell (never API data)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
