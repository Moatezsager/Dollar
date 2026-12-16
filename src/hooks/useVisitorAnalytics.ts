import { useEffect } from 'react';
import { safeStorage, safeSessionStorage } from '../utils/storage';

export function useVisitorAnalytics(page: string) {
  useEffect(() => {
    if (navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
    // Tell the socket layer which public page this device is on now.
    const pagePathNow = page === 'dashboard' ? '/' : `/${page}`;
    (window as Window & { __visitorPage?: string }).__visitorPage = pagePathNow;
    window.dispatchEvent(new CustomEvent('visitor-page', { detail: pagePathNow }));
    const controller = new AbortController();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      if (!crypto.randomUUID) return;
      const now = Date.now();
      const previous = Number(safeSessionStorage.getItem('analytics_active') || 0);
      // Same stable device identity as the socket visitor log.
      let visitorId = safeStorage.getItem('analytics_visitor') || safeStorage.getItem('__deviceId');
      if (!visitorId || !/^[a-zA-Z0-9_-]{16,80}$/.test(visitorId)) { visitorId = crypto.randomUUID(); }
      safeStorage.setItem('analytics_visitor', visitorId);
      safeStorage.setItem('__deviceId', visitorId);
      let sessionId = safeSessionStorage.getItem('analytics_session');
      if (!sessionId || now - previous > 30 * 60000) { sessionId = crypto.randomUUID(); safeSessionStorage.setItem('analytics_session', sessionId); }
      safeSessionStorage.setItem('analytics_active', String(now));
      const pagePath = page === 'dashboard' ? '/' : `/${page}`;
      const marker = `analytics_view:${pagePath}`;
      if (now - Number(safeSessionStorage.getItem(marker) || 0) < 30000) return;
      safeSessionStorage.setItem(marker, String(now));
      let referrer = '';
      try { const url = new URL(document.referrer); if (url.origin !== location.origin) referrer = url.origin; } catch {}
      deadline = setTimeout(() => controller.abort(), 7000);
      void fetch('/api/analytics/track', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ visitorId, sessionId, pagePath, referrer })
      }).catch(() => {}).finally(() => clearTimeout(deadline));
    }, 500);
    return () => { clearTimeout(timer); clearTimeout(deadline); controller.abort(); };
  }, [page]);
}
