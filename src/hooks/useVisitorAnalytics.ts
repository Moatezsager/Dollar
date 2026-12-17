import { useEffect } from 'react';
import { safeStorage, getOrCreateDeviceId } from '../utils/storage';

/**
 * One pageview per public page navigation.
 *
 * Session identity lives in localStorage, shared by every tab of this
 * browser: sessionStorage is per-tab, so two tabs used to count as two
 * sessions (and a "returning visitor") for one person reading one site.
 * A session ends after 30 minutes without a pageview.
 *
 * The event is sent immediately with keepalive and is never aborted by
 * navigation: the previous 500ms delay + abort-on-unmount silently
 * dropped every page the visitor left quickly, so fast navigation read
 * as fewer pageviews. Duplicate suppression (30s per page/session) is
 * enforced both here and on the server.
 */
export function useVisitorAnalytics(page: string, tab: string = 'main') {
  useEffect(() => {
    if (navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
    // Tell the socket layer which public page this device is on now.
    // Dashboard tabs are real sections visitors read (gold, charts,
    // converter, more); recording them all as '/' hid what is most viewed.
    const pagePath = page !== 'dashboard' ? `/${page}`
      : tab === 'gold' ? '/gold' : tab === 'charts' ? '/charts'
      : tab === 'converter' ? '/converter' : tab === 'more' ? '/more' : '/';
    (window as Window & { __visitorPage?: string }).__visitorPage = pagePath;
    window.dispatchEvent(new CustomEvent('visitor-page', { detail: pagePath }));
    if (!crypto.randomUUID) return;
    const now = Date.now();
    const previous = Number(safeStorage.getItem('analytics_active') || 0);
    // Same stable device identity as the socket visitor log, resolved
    // through the one shared helper (storage keys + cookie mirror).
    const visitorId = getOrCreateDeviceId();
    let sessionId = safeStorage.getItem('analytics_session');
    if (!sessionId || now - previous > 30 * 60000) { sessionId = crypto.randomUUID(); safeStorage.setItem('analytics_session', sessionId); }
    safeStorage.setItem('analytics_active', String(now));
    const marker = `analytics_view:${pagePath}`;
    if (now - Number(safeStorage.getItem(marker) || 0) < 30000) return;
    safeStorage.setItem(marker, String(now));
    let referrer = '';
    try { const url = new URL(document.referrer); if (url.origin !== location.origin) referrer = url.origin; } catch {}
    void fetch('/api/analytics/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ visitorId, sessionId, pagePath, referrer })
    }).catch(() => {});
  }, [page, tab]);
}
