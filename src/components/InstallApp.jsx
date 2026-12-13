import React, { useEffect, useState } from 'react';
import { Download, Share } from 'lucide-react';
import { useT } from '../i18n/LanguageContext.jsx';

// "Install the app" button: Android/desktop Chrome use the browser's install prompt; iOS Safari has none,
// so a short how-to is shown instead. Hidden when the app already runs installed.
function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export default function InstallApp({ compact = false }) {
  const { tr } = useT();
  const [deferred, setDeferred] = useState(null);
  const [installed, setInstalled] = useState(() => isStandalone());
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); };
    const onInstalled = () => { setInstalled(true); setDeferred(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;
  const ios = isIos();
  if (!deferred && !ios) return null;

  const install = async () => {
    if (deferred) {
      deferred.prompt();
      try { await deferred.userChoice; } catch { /* ignore */ }
      setDeferred(null);
    } else {
      setShowHelp((v) => !v);
    }
  };

  return (
    <div className={`install-app ${compact ? 'compact' : ''}`}>
      <button type="button" className="btn btn-secondary btn-sm install-app-btn" onClick={install}>
        <Download size={14} /> {tr("Install app")}
      </button>
      {showHelp && (
        <div className="install-app-help">
          <Share size={14} /> {tr("In Safari tap Share, then “Add to Home Screen”.")}
        </div>
      )}
    </div>
  );
}
