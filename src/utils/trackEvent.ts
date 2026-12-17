import { safeStorage, getOrCreateDeviceId } from './storage';

/**
 * Batched interaction events: item opened, search, share, converter use,
 * outbound Telegram/Facebook click. Queued in memory and flushed at most
 * every 15 seconds (or on page hide), one request per batch, so free-tier
 * writes stay bounded. Same event at most once per 30 seconds per session
 * here and on the server. DNT/GPC disable everything.
 */
const queue = new Set<string>();
const lastSent = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

const optedOut = () => navigator.doNotTrack === '1'
  || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.size || optedOut() || !crypto.randomUUID) { queue.clear(); return; }
  const events = [...queue].slice(0, 20);
  queue.clear();
  const now = Date.now();
  const previous = Number(safeStorage.getItem('analytics_active') || 0);
  let sessionId = safeStorage.getItem('analytics_session');
  if (!sessionId || now - previous > 30 * 60000) {
    sessionId = crypto.randomUUID();
    safeStorage.setItem('analytics_session', sessionId);
  }
  safeStorage.setItem('analytics_active', String(now));
  void fetch('/api/analytics/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ visitorId: getOrCreateDeviceId(), sessionId, events })
  }).catch(() => {});
}

export function trackEvent(name: string) {
  if (optedOut()) return;
  const now = Date.now();
  if (now - (lastSent.get(name) || 0) < 30000) return;
  lastSent.set(name, now);
  queue.add(name);
  if (queue.size >= 10) flush();
  else if (!timer) timer = setTimeout(flush, 15000);
}

/** Outbound official links anywhere in the UI, counted once per click. */
export function installLinkTracking() {
  if (listenersInstalled || optedOut()) return;
  listenersInstalled = true;
  document.addEventListener('click', event => {
    const anchor = (event.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    if (/t\.me\/libya_index_dollar/.test(anchor.href)) trackEvent('link:telegram');
    else if (/facebook\.com\/libyaindex/.test(anchor.href)) trackEvent('link:facebook');
  }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
}
