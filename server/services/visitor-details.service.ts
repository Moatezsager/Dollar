import { BlockList, isIP } from 'node:net';
import { UAParser } from 'ua-parser-js';
import type { DeviceLogEntry, VisitorPageEntry } from '../types';

/** Public SPA paths a visitor device record may report (mirrors analytics). */
export const VISITOR_PAGES = ['/', '/gold', '/charts', '/converter', '/more', '/api', '/contact', '/about', '/privacy', '/terms'] as const;

export function normalizeVisitorPage(value: unknown): string | null {
  return typeof value === 'string' && (VISITOR_PAGES as readonly string[]).includes(value) ? value : null;
}

const cleanClaim = (value: unknown, max = 80): string =>
  typeof value === 'string' ? value.replace(/["\\<>]/g, '').trim().slice(0, max) : '';

export interface VisitorHeaders {
  'accept-language'?: unknown;
  'sec-ch-ua-model'?: unknown;
  'sec-ch-ua-platform'?: unknown;
  'sec-ch-ua-platform-version'?: unknown;
  'sec-ch-ua-mobile'?: unknown;
}

/**
 * Describe a visitor from its User-Agent plus any Client Hints / language
 * headers the browser actually sent. Every value is an unverified browser
 * claim; reduced Android UAs stay honestly unknown instead of guessed.
 */
export function describeVisitor(ua: string, headers: VisitorHeaders = {}) {
  const parsed = new UAParser(ua.slice(0, 500)).getResult();
  const bot = /bot|crawler|spider|headless/i.test(ua);
  const android = parsed.os.name === 'Android';
  const reduced = android && /Android 10; K\)/.test(ua);
  const hintModel = cleanClaim(headers['sec-ch-ua-model']);
  const hintPlatform = cleanClaim(headers['sec-ch-ua-platform'], 40);
  const hintPlatformVersion = cleanClaim(headers['sec-ch-ua-platform-version'], 20);
  const model = reduced && !hintModel ? '' : hintModel || parsed.device.model || '';
  const vendor = parsed.device.vendor || '';
  const mobileHint = headers['sec-ch-ua-mobile'] === '?1';
  const deviceType = bot ? 'Bot' : parsed.device.type === 'tablet' ? 'Tablet'
    : parsed.device.type === 'mobile' || mobileHint ? 'Mobile' : parsed.device.type ? 'Other'
    : /Windows|macOS|Linux|Chrome OS/.test(parsed.os.name || '') ? 'Desktop' : 'Unknown';

  let osName = parsed.os.name || '';
  let osVersion = reduced ? '' : parsed.os.version || '';
  // Client Hints platform version: Android reports its real release
  // ("14.0.0"); Windows reports 13+ for Windows 11, below that Windows 10.
  if (hintPlatformVersion && /^\d+(\.\d+){0,3}$/.test(hintPlatformVersion)) {
    if (android || hintPlatform === 'Android') {
      osName = 'Android';
      osVersion = hintPlatformVersion.replace(/(\.0)+$/, '');
    } else if (osName === 'Windows' || hintPlatform === 'Windows') {
      osName = 'Windows';
      osVersion = Number(hintPlatformVersion.split('.')[0]) >= 13 ? '11' : '10';
    }
  }
  const os = reduced && !osVersion ? 'Android (الإصدار غير متاح)'
    : osName === 'Windows' && osVersion === '10' && !hintPlatformVersion ? 'Windows 10 / 11'
    : [osName, osVersion].filter(Boolean).join(' ') || 'غير محدد';
  const language = cleanClaim(String(headers['accept-language'] || '').split(',')[0].split(';')[0], 35);
  return {
    deviceType,
    deviceName: bot ? 'روبوت / أداة آلية' : [vendor, model].filter(Boolean).join(' ') ||
      (android ? 'جهاز Android' : deviceType === 'Desktop' ? 'كمبيوتر' : 'جهاز غير محدد'),
    deviceModel: model,
    deviceVendor: vendor,
    modelSource: hintModel ? 'browser' as const : undefined,
    os,
    osName: osName || 'غير محدد',
    osVersion,
    browser: [parsed.browser.name, parsed.browser.major].filter(Boolean).join(' ') || 'غير محدد',
    browserName: parsed.browser.name || 'غير محدد',
    browserVersion: parsed.browser.version || '',
    language: /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(language) ? language : ''
  };
}

/**
 * Record a page view on a device log: current page + compact per-page
 * totals. The same page re-reported within 30 seconds (socket reconnect,
 * second tab, visitor_device replay) refreshes presence without counting
 * another view — the same suppression window page analytics uses, so the
 * two pageview readings cannot drift apart on reconnects.
 */
export function applyVisitorPage(log: DeviceLogEntry, page: string, nowIso: string): void {
  log.currentPage = page;
  log.last_active = nowIso;
  const pages: VisitorPageEntry[] = Array.isArray(log.pages) ? log.pages : [];
  const entry = pages.find(p => p.path === page);
  if (entry) {
    if (Date.parse(nowIso) - Date.parse(entry.lastSeenAt || '') >= 30000) entry.views = (entry.views || 0) + 1;
    entry.lastSeenAt = nowIso;
  } else pages.push({ path: page, views: 1, lastSeenAt: nowIso });
  log.pages = pages
    .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)))
    .slice(0, VISITOR_PAGES.length);
  log.pageViews = log.pages.reduce((sum, p) => sum + (p.views || 0), 0);
}

const timeOf = (value: unknown): number => {
  const t = Date.parse(String(value || ''));
  return Number.isFinite(t) ? t : 0;
};

/**
 * Merge duplicate records that share one validated deviceId into a single
 * record: earliest first visit, latest activity, summed counters, union of
 * pages, descriptive fields from the most recently active record (a known
 * browser-reported model wins over an empty one). Distinct deviceIds are
 * never merged, even when they share an IP or User-Agent.
 */
export function mergeVisitorLogs(logs: DeviceLogEntry[]): DeviceLogEntry[] {
  const byDevice = new Map<string, DeviceLogEntry[]>();
  const order: string[] = [];
  for (const log of logs) {
    const key = log.deviceId || log.id;
    if (!key) continue;
    if (!byDevice.has(key)) { byDevice.set(key, []); order.push(key); }
    byDevice.get(key)!.push(log);
  }
  return order.map(key => {
    const group = byDevice.get(key)!;
    if (group.length === 1) return group[0];
    const sorted = [...group].sort((a, b) => timeOf(b.last_active || b.timestamp) - timeOf(a.last_active || a.timestamp));
    const merged: DeviceLogEntry = { ...sorted[0] };
    const firstVisit = group.map(l => l.firstVisit || l.timestamp).filter(Boolean)
      .sort((a, b) => timeOf(a) - timeOf(b))[0];
    if (firstVisit) merged.firstVisit = firstVisit;
    merged.visits = group.reduce((sum, l) => sum + (l.visits || 0), 0);
    merged.connections = group.reduce((sum, l) => sum + (l.connections ?? l.visits ?? 0), 0);
    merged.isOnline = group.some(l => l.isOnline);
    merged.activeSockets = group.reduce((sum, l) => sum + (l.activeSockets || 0), 0);
    const withModel = sorted.find(l => l.deviceModel);
    if (withModel && !merged.deviceModel) {
      merged.deviceModel = withModel.deviceModel;
      merged.deviceName = withModel.deviceName;
      merged.modelSource = withModel.modelSource;
    }
    const pages = new Map<string, VisitorPageEntry>();
    for (const log of group) for (const page of log.pages || []) {
      const existing = pages.get(page.path);
      if (existing) {
        existing.views += page.views || 0;
        if (timeOf(page.lastSeenAt) > timeOf(existing.lastSeenAt)) existing.lastSeenAt = page.lastSeenAt;
      } else pages.set(page.path, { ...page });
    }
    merged.pages = [...pages.values()]
      .sort((a, b) => timeOf(b.lastSeenAt) - timeOf(a.lastSeenAt))
      .slice(0, VISITOR_PAGES.length);
    merged.pageViews = merged.pages.reduce((sum, p) => sum + (p.views || 0), 0);
    if (!merged.currentPage) merged.currentPage = sorted.find(l => l.currentPage)?.currentPage || null;
    return merged;
  });
}
/**
 * Resolve the visitor IP behind Render.
 *
 * Render's public edge is Cloudflare: it appends the real client IP to
 * X-Forwarded-For and also sends it as CF-Connecting-IP / True-Client-IP
 * (Render's own analytics-proxy guide documents both headers; Cloudflare
 * rejects/overwrites client-supplied copies). The chain that reaches this
 * process is therefore:
 *
 *   X-Forwarded-For: [client-forged entries..., real client, CF edge IP]
 *   socket peer:     Render's private ingress address (10.x)
 *
 * The previous resolver took the rightmost *public* XFF entry — that is
 * the Cloudflare edge address, not the visitor. Edge addresses rotate per
 * connection and geolocate to random cities/ISPs, which is why the same
 * visitor's "location" jumped around and every reconnect looked like a
 * new network. Express `trust proxy: 1` had the same off-by-one: it also
 * resolved to the edge address, so per-IP rate limits and bans were
 * keyed on shared edge IPs. The app now uses `trust proxy: 2` (Render
 * ingress + CF edge) and this resolver for every stored/compared IP.
 *
 * Trust rules, in order:
 * 1. Peer is a private/loopback address (the request arrived through the
 *    platform ingress, the only way in on Render): CF-Connecting-IP, then
 *    True-Client-IP, are edge-written and unforgeable by the client.
 * 2. XFF fallback (edge headers missing): with two or more public entries
 *    the visitor is the second from the right — the rightmost public
 *    entry is the edge hop, anything left of the visitor may be forged.
 *    A single public entry is taken as-is (single-hop proxy / local dev).
 * 3. Peer is a public address (direct exposure, no platform ingress):
 *    forwarded headers are client-controlled — a forger can make them
 *    mutually consistent — so they are ignored and the peer address
 *    itself is the only honest answer.
 */
export function visitorIp(headers: Record<string, unknown> = {}, remote: string = ''): string {
  const clean = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const ip = value.trim().replace(/^::ffff:(?=\d+\.)/i, '');
    return isIP(ip) ? ip : '';
  };
  const isPrivate = (ip: string): boolean => {
    const version = isIP(ip);
    if (!version) return false;
    return version === 4 ? privateRanges.check(ip, 'ipv4')
      : !globalV6.check(ip, 'ipv6') || privateRanges.check(ip, 'ipv6');
  };
  const peer = clean(remote);
  const edgeHeader = clean(headers['cf-connecting-ip']) || clean(headers['true-client-ip']);
  const forwarded = typeof headers['x-forwarded-for'] === 'string' ? headers['x-forwarded-for'] : '';
  const chain = forwarded.split(',').slice(-10).map(clean).filter(Boolean);
  const publics = chain.filter(ip => !isPrivate(ip));
  const chainVisitor = publics.length >= 2 ? publics[publics.length - 2] : publics[0] || '';

  if (peer && isPrivate(peer)) return edgeHeader || chainVisitor || chain[chain.length - 1] || peer;
  return peer;
}

const privateRanges = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) privateRanges.addSubnet(address, prefix, 'ipv4');
privateRanges.addSubnet('2001:db8::', 32, 'ipv6');
privateRanges.addSubnet('2001::', 23, 'ipv6');
privateRanges.addSubnet('2002::', 16, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/**
 * IP-based location only — never GPS, and deliberately country-level.
 * A city inferred from a network address is usually the ISP/carrier point
 * of presence (or a VPN/NAT egress), so presenting it as the visitor's
 * city was a random-looking reading even with the correct IP. The honest
 * reading is the network's country; `locationCity`/`locationRegion` stay
 * in the contract but are always empty, and no city/region is even
 * requested from the provider.
 *
 * Source order: the edge `CF-IPCountry` header when the caller supplies a
 * valid one (instant, no external request, no visitor IP leaves the
 * server), otherwise the bounded ipwho.is lookup below, which also
 * returns the network provider/ASN. `locationAccuracy` is 'country' for
 * every successful answer, 'local' for private/reserved addresses, and
 * 'unavailable'/'limited' when there is no answer — never a guess.
 */
export interface VisitorLocation {
  location: string;
  locationStatus: 'approximate' | 'local' | 'unavailable' | 'limited';
  locationAccuracy: 'city' | 'country' | 'local' | 'unavailable' | 'limited';
  locationCountry: string;
  locationCountryCode: string;
  locationRegion: string;
  locationCity: string;
  networkProvider: string;
  networkAsn: string;
}
const blankLocation = { locationCountry: '', locationCountryCode: '', locationRegion: '', locationCity: '', networkProvider: '', networkAsn: '' };
const unavailable: VisitorLocation = { location: 'غير متاح', locationStatus: 'unavailable', locationAccuracy: 'unavailable', ...blankLocation };
const limited: VisitorLocation = { location: 'مؤجل بسبب حد الطلبات', locationStatus: 'limited', locationAccuracy: 'limited', ...blankLocation };
const cache = new Map<string, { value: VisitorLocation; expires: number }>();
const pending = new Map<string, Promise<VisitorLocation>>();
let minuteStart = 0, minuteCount = 0, dayStart = 0, dayCount = 0, blockedUntil = 0;
const DAY = 86400000;

function countryLocation(code: string, englishName: string, provider = '', asn = ''): VisitorLocation {
  let arabic = '';
  try { arabic = new Intl.DisplayNames(['ar'], { type: 'region' }).of(code) || ''; } catch { /* keep English */ }
  let english = englishName;
  if (!english) { try { english = new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || ''; } catch { /* code only */ } }
  const label = arabic && english && arabic !== english ? `${arabic} (${english})` : arabic || english || code;
  return {
    location: `${label} — دولة الشبكة تقريبية`,
    locationStatus: 'approximate',
    locationAccuracy: 'country',
    locationCountry: english,
    locationCountryCode: code,
    locationRegion: '',
    locationCity: '',
    networkProvider: provider,
    networkAsn: asn
  };
}

export async function locateVisitor(ip: string, edgeCountryCode?: unknown): Promise<VisitorLocation> {
  const version = isIP(ip);
  if (!version) return unavailable;
  if (version === 4 ? privateRanges.check(ip, 'ipv4') : !globalV6.check(ip, 'ipv6') || privateRanges.check(ip, 'ipv6')) {
    return { location: 'شبكة محلية / عنوان غير عام', locationStatus: 'local', locationAccuracy: 'local', ...blankLocation };
  }
  const now = Date.now(), saved = cache.get(ip);
  if (saved && saved.expires > now) return saved.value;
  if (pending.has(ip)) return pending.get(ip)!;
  // Edge country header (CF-IPCountry): 'XX' unknown and 'T1' Tor carry no
  // country, so they fall through to the provider lookup.
  const hint = typeof edgeCountryCode === 'string' ? edgeCountryCode.trim().toUpperCase() : '';
  if (/^[A-Z]{2}$/.test(hint) && hint !== 'XX' && hint !== 'T1') {
    const value = countryLocation(hint, '');
    if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
    cache.set(ip, { value, expires: now + DAY });
    return value;
  }
  if (now - minuteStart >= 60000) { minuteStart = now; minuteCount = 0; }
  if (now - dayStart >= DAY) { dayStart = now; dayCount = 0; }
  // Per-process budget; provider 429 backoff also protects quotas shared across restarts/instances.
  if (pending.size >= 2 || minuteCount >= 20 || dayCount >= 900 || now < blockedUntil) return limited;
  minuteCount++; dayCount++;
  const request = (async () => {
    let value = unavailable;
    try {
      const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country,country_code,connection.isp,connection.org,connection.asn`, {
        signal: AbortSignal.timeout(4000), redirect: 'error', headers: { 'User-Agent': 'Dollar-Price-Web/1.0' }
      });
      if (response.status === 429) blockedUntil = Date.now() + DAY;
      if (response.ok) {
        const data: any = await response.json();
        const field = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 80) : '';
        const code = /^[A-Z]{2}$/.test(field(data.country_code)) ? field(data.country_code) : '';
        if (data.success === true && code) {
          value = countryLocation(code, field(data.country),
            field(data.connection?.isp) || field(data.connection?.org),
            Number.isInteger(data.connection?.asn) ? `AS${data.connection.asn}` : '');
        }
      }
    } catch { /* Location failure must not interrupt live prices or leave a pending label. */ }
    if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
    cache.set(ip, { value, expires: Date.now() + (value.locationStatus === 'approximate' ? DAY : 15 * 60000) });
    return value;
  })();
  pending.set(ip, request);
  try { return await request; } finally { pending.delete(ip); }
}
