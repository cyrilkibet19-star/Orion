import { useEffect, useRef } from 'react';

/**
 * Where the API lives. Empty on the website (same address). A native app shell is loaded from the
 * phone itself, so it is built with VITE_API_BASE_URL=https://<your site> to reach the server.
 */
const BASE = String(import.meta.env?.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
export const apiUrl = (path: string) => (path.startsWith('/') ? `${BASE}${path}` : path);

/**
 * Keeps a screen in step with changes made elsewhere (an admin approving, a coach marking a
 * register): reloads when the person returns to the app, reconnects, and every 30s while visible.
 */
export function useLiveRefresh(load: () => unknown, everyMs = 30_000) {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 2_000) return;
      last = Date.now();
      void ref.current();
    };
    const timer = window.setInterval(run, everyMs);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    window.addEventListener('online', run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
      window.removeEventListener('online', run);
    };
  }, [everyMs]);
}
