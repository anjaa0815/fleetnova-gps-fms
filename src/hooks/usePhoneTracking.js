import { useEffect, useRef, useState } from 'react';
import { driverAppApi } from '../services/api.js';

const SEND_EVERY_MS = 10000;   // a batch every 10 s
const KEEP_POINT_MS = 5000;    // at most one point per 5 s
const MAX_BUFFER = 300;        // offline: keep the newest 300 points

// Sends the phone's GPS position to the server while `enabled`. A browser only reports positions while the page
// is open and the screen is on, so the screen is kept awake (Wake Lock) while sharing.
// status: 'off' | 'starting' | 'sharing' | 'denied' | 'unsupported'
export default function usePhoneTracking(enabled) {
  const [status, setStatus] = useState('off');
  const [lastSentAt, setLastSentAt] = useState(null);
  const [problem, setProblem] = useState('');
  const buffer = useRef([]);
  const lastKept = useRef(0);

  useEffect(() => {
    if (!enabled) { setStatus('off'); return undefined; }
    if (!('geolocation' in navigator)) { setStatus('unsupported'); return undefined; }

    setStatus('starting');
    let stopped = false;
    let wakeLock = null;
    let sending = false;

    const takeWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch { /* not allowed: the screen may turn off */ }
    };
    takeWakeLock();
    const onVisible = () => { if (document.visibilityState === 'visible') takeWakeLock(); };
    document.addEventListener('visibilitychange', onVisible);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (stopped) return;
        setStatus('sharing');
        const now = Date.now();
        if (now - lastKept.current < KEEP_POINT_MS) return;
        lastKept.current = now;
        const c = pos.coords;
        buffer.current.push({
          lat: c.latitude, lng: c.longitude, speed: c.speed, heading: c.heading, altitude: c.altitude,
          accuracy: c.accuracy, timestamp: pos.timestamp || now
        });
        if (buffer.current.length > MAX_BUFFER) buffer.current.splice(0, buffer.current.length - MAX_BUFFER);
      },
      (err) => {
        if (stopped) return;
        if (err.code === 1) setStatus('denied');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );

    const flush = async () => {
      if (sending || buffer.current.length === 0) return;
      sending = true;
      const batch = buffer.current.slice(0, 30);
      try {
        await driverAppApi.location(batch);
        buffer.current.splice(0, batch.length);
        setLastSentAt(new Date());
        setProblem('');
      } catch (err) {
        // a 429 or a network error: keep the points, try again on the next round
        setProblem(err?.message || 'offline');
      } finally {
        sending = false;
      }
    };
    const timer = setInterval(flush, SEND_EVERY_MS);

    return () => {
      stopped = true;
      clearInterval(timer);
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', onVisible);
      try { wakeLock?.release(); } catch { /* ignore */ }
    };
  }, [enabled]);

  return { status, lastSentAt, problem };
}
