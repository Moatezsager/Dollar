import { UAParser } from 'ua-parser-js';
import { db, supabase } from '../db';
import { appConfig } from '../config';

const recent = new Map<string, number>();
let activeWrites = 0;
export const analyticsWriteHealth = { localOnly: 0, since: new Date().toISOString() };
let lastWarning = 0;
function recordLocalOnly() {
  analyticsWriteHealth.localOnly++;
  if (Date.now() - lastWarning > 60000) {
    console.warn('[Analytics] Remote write unavailable; events retained locally. Admin report shows the missing-sync count.');
    lastWarning = Date.now();
  }
}
export async function recordPageview(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const ua = String(req.headers['user-agent'] || '').slice(0, 512);
  if (appConfig.enableUserTracking === false || req.headers.dnt === '1' || req.headers['sec-gpc'] === '1' || /bot|crawler|spider|headless|preview/i.test(ua)) return res.sendStatus(204);
  const { visitorId, sessionId, pagePath, referrer } = req.body || {};
  // Same bounds as the socket deviceId, so one identity is valid on both.
  const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
  if (!validId(visitorId) || !validId(sessionId) || !['/', '/gold', '/charts', '/converter', '/more', '/api', '/contact', '/about', '/privacy', '/terms'].includes(pagePath)
    || (referrer !== undefined && (typeof referrer !== 'string' || referrer.length > 2048))) return res.sendStatus(400);
  const now = Date.now(), key = `${visitorId}:${sessionId}:${pagePath}`;
  if ((recent.get(key) || 0) > now) return res.sendStatus(204);
  // Prune expired keys only when the map is actually full, instead of
  // scanning up to 10,000 entries on every pageview.
  if (recent.size >= 10000) for (const [id, expires] of recent) if (expires <= now) recent.delete(id);
  if (recent.size >= 10000 || activeWrites >= 10) return res.status(429).set('Retry-After', '60').end();
  let source = '';
  try {
    const url = new URL(referrer);
    // Same-site referrers are internal navigation, not a traffic source.
    if (['https:', 'http:'].includes(url.protocol) && url.hostname !== String(req.headers.host || '').split(':')[0]) source = url.origin;
  } catch {}
  const parsed = new UAParser(ua).getResult();
  const event = {
    visitor_id: visitorId, session_id: sessionId, page_path: pagePath, referrer: source,
    // Unknown agents stay Unknown; defaulting them to Desktop invented a
    // device class for anything UAParser could not classify.
    device_type: parsed.device.type === 'mobile' ? 'Mobile' : parsed.device.type === 'tablet' ? 'Tablet'
      : /Windows|macOS|Linux|Chrome OS/.test(parsed.os.name || '') ? 'Desktop' : 'Unknown',
    device_vendor: parsed.device.vendor || 'Unknown', device_model: parsed.device.model || 'Unknown',
    os_name: parsed.os.name || 'Unknown', os_version: parsed.os.version || '',
    browser_name: parsed.browser.name || 'Unknown', browser_version: parsed.browser.version || '',
    created_at: new Date(now).toISOString()
  };
  recent.set(key, now + 30000);
  activeWrites++;
  try {
    const fields = Object.keys(event);
    db.prepare(`INSERT INTO analytics_events (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`)
      .run(...Object.values(event).map((value, i) => fields[i] === 'created_at' ? value.replace('T', ' ').slice(0, 19) : value));
    if (supabase) {
      try {
        const { error } = await supabase.from('analytics_events').insert([event]).abortSignal(AbortSignal.timeout(5000));
        if (error) recordLocalOnly();
      } catch { recordLocalOnly(); }
    } else recordLocalOnly();
    res.sendStatus(204);
  } catch {
    recent.delete(key);
    res.sendStatus(503);
  } finally { activeWrites--; }
}

const EVENT_NAME = /^(item_view:[A-Z][A-Z0-9_]{1,19}|search|share|converter_use|link:(telegram|facebook))$/;
/**
 * Batched interaction events (item opened, search, share, converter use,
 * outbound link). Stored in the same table as /event/<name> rows so no
 * schema change is needed; summarizeAnalytics keeps them out of pageviews.
 * One accepted event per visitor/session/name per 30 seconds, max 20 per
 * batch, one SQLite transaction and one Supabase insert per batch.
 */
export async function recordEvents(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const ua = String(req.headers['user-agent'] || '').slice(0, 512);
  if (appConfig.enableUserTracking === false || req.headers.dnt === '1' || req.headers['sec-gpc'] === '1' || /bot|crawler|spider|headless|preview/i.test(ua)) return res.sendStatus(204);
  const { visitorId, sessionId, events } = req.body || {};
  const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
  if (!validId(visitorId) || !validId(sessionId) || !Array.isArray(events) || events.length > 20
    || events.some((e: unknown) => typeof e !== 'string' || !EVENT_NAME.test(e))) return res.sendStatus(400);
  const now = Date.now();
  const accepted = [...new Set<string>(events)].filter(name => {
    const key = `${visitorId}:${sessionId}:/event/${name}`;
    if ((recent.get(key) || 0) > now) return false;
    if (recent.size >= 10000) for (const [id, expires] of recent) if (expires <= now) recent.delete(id);
    if (recent.size >= 10000) return false;
    recent.set(key, now + 30000);
    return true;
  });
  if (!accepted.length) return res.sendStatus(204);
  if (activeWrites >= 10) return res.status(429).set('Retry-After', '60').end();
  const parsed = new UAParser(ua).getResult();
  const rows = accepted.map(name => ({
    visitor_id: visitorId, session_id: sessionId, page_path: `/event/${name}`, referrer: '',
    device_type: parsed.device.type === 'mobile' ? 'Mobile' : parsed.device.type === 'tablet' ? 'Tablet'
      : /Windows|macOS|Linux|Chrome OS/.test(parsed.os.name || '') ? 'Desktop' : 'Unknown',
    device_vendor: parsed.device.vendor || 'Unknown', device_model: parsed.device.model || 'Unknown',
    os_name: parsed.os.name || 'Unknown', os_version: parsed.os.version || '',
    browser_name: parsed.browser.name || 'Unknown', browser_version: parsed.browser.version || '',
    created_at: new Date(now).toISOString()
  }));
  activeWrites++;
  try {
    const fields = Object.keys(rows[0]);
    const insert = db.prepare(`INSERT INTO analytics_events (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`);
    for (const row of rows) insert.run(...Object.values(row).map((value, i) => fields[i] === 'created_at' ? String(value).replace('T', ' ').slice(0, 19) : value));
    if (supabase) {
      try {
        const { error } = await supabase.from('analytics_events').insert(rows).abortSignal(AbortSignal.timeout(5000));
        if (error) recordLocalOnly();
      } catch { recordLocalOnly(); }
    } else recordLocalOnly();
    res.sendStatus(204);
  } catch { res.sendStatus(503); } finally { activeWrites--; }
}
