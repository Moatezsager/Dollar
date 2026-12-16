import { BlockList, isIP } from 'node:net';
import { UAParser } from 'ua-parser-js';
import type { DeviceLogEntry, VisitorPageEntry } from '../types';

/** Public SPA paths a visitor device record may report (mirrors analytics). */
export const VISITOR_PAGES = ['/', '/api', '/contact', '/about', '/privacy', '/terms'] as const;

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

/** Record a page view on a device log: current page + compact per-page totals. */
export function applyVisitorPage(log: DeviceLogEntry, page: string, nowIso: string): void {
  log.currentPage = page;
  log.last_active = nowIso;
  const pages: VisitorPageEntry[] = Array.isArray(log.pages) ? log.pages : [];
  const entry = pages.find(p => p.path === page);
  if (entry) { entry.views = (entry.views || 0) + 1; entry.lastSeenAt = nowIso; }
  else pages.push({ path: page, views: 1, lastSeenAt: nowIso });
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
// Match the Web app's single trusted reverse-proxy hop, skipping internal private proxy add-ons (Render/Cloudflare)
export function visitorIp(forwarded: unknown, remote: string = '', directHeader?: unknown): string {
  // 1. Direct trusted proxy header if supplied (e.g. CF-Connecting-IP, X-Real-IP)
  if (typeof directHeader === 'string' && directHeader.trim()) {
    const direct = directHeader.split(',')[0].trim().replace(/^::ffff:(?=\d+\.)/i, '');
    if (isIP(direct)) {
      const v = isIP(direct);
      const isPriv = v === 4 ? privateRanges.check(direct, 'ipv4') : (!globalV6.check(direct, 'ipv6') || privateRanges.check(direct, 'ipv6'));
      if (!isPriv) return direct;
    }
  }

  // 2. Comma-separated X-Forwarded-For chain:
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const list = forwarded.split(',').map(s => s.trim().replace(/^::ffff:(?=\d+\.)/i, '')).filter(s => isIP(s));
    if (list.length > 0) {
      // Find the rightmost public (non-private) IP in the chain to avoid internal load-balancer hops (Render/K8s/Docker)
      const publicIp = [...list].reverse().find(ip => {
        const v = isIP(ip);
        if (v === 4) return !privateRanges.check(ip, 'ipv4');
        return globalV6.check(ip, 'ipv6') && !privateRanges.check(ip, 'ipv6');
      });
      if (publicIp) return publicIp;
      // If all are private or local, return the rightmost valid IP
      return list.at(-1)!;
    }
  }

  // 3. Fallback to clean remoteAddress
  const cleanRemote = String(remote || '').trim().replace(/^::ffff:(?=\d+\.)/i, '');
  return isIP(cleanRemote) ? cleanRemote : '';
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

const LOCATION_ARABIC: Record<string, string> = {
  'Libya': 'ليبيا', 'Tripoli': 'طرابلس', 'Benghazi': 'بنغازي', 'Misrata': 'مصراتة',
  'Zawiya': 'الزاوية', 'Al Bayda': 'البيضاء', 'Tobruk': 'طبرق', 'Sabha': 'سبها',
  'Sirte': 'سرت', 'Zliten': 'زليتن', 'Tunisia': 'تونس', 'Egypt': 'مصر',
  'Turkey': 'تركيا', 'United States': 'الولايات المتحدة', 'United Kingdom': 'المملكة المتحدة',
  'Germany': 'ألمانيا', 'Italy': 'إيطاليا', 'France': 'فرنسا', 'United Arab Emirates': 'الإمارات',
  'Saudi Arabia': 'السعودية', 'Jordan': 'الأردن'
};

/**
 * IP-based location only — never GPS. `locationAccuracy` states honestly
 * how precise the answer is: 'city' means an approximate city inferred
 * from the network address (often the provider's point of presence, and
 * wrong under VPN/mobile carrier NAT), 'country' country-level only,
 * 'local' a private/reserved address, 'unavailable'/'limited' no answer.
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
const arabicPlace = (raw: string) => LOCATION_ARABIC[raw] ? `${LOCATION_ARABIC[raw]} (${raw})` : raw;

export async function locateVisitor(ip: string): Promise<VisitorLocation> {
  const version = isIP(ip);
  if (!version) return unavailable;
  if (version === 4 ? privateRanges.check(ip, 'ipv4') : !globalV6.check(ip, 'ipv6') || privateRanges.check(ip, 'ipv6')) {
    return { location: 'شبكة محلية / عنوان غير عام', locationStatus: 'local', locationAccuracy: 'local', ...blankLocation };
  }
  const now = Date.now(), saved = cache.get(ip);
  if (saved && saved.expires > now) return saved.value;
  if (pending.has(ip)) return pending.get(ip)!;
  if (now - minuteStart >= 60000) { minuteStart = now; minuteCount = 0; }
  if (now - dayStart >= DAY) { dayStart = now; dayCount = 0; }
  // Per-process budget; provider 429 backoff also protects quotas shared across restarts/instances.
  if (pending.size >= 2 || minuteCount >= 20 || dayCount >= 900 || now < blockedUntil) return limited;
  minuteCount++; dayCount++;
  const request = (async () => {
    let value = unavailable;
    try {
      const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country,country_code,region,city,connection.isp,connection.org,connection.asn`, {
        signal: AbortSignal.timeout(4000), redirect: 'error', headers: { 'User-Agent': 'Dollar-Price-Web/1.0' }
      });
      if (response.status === 429) blockedUntil = Date.now() + DAY;
      if (response.ok) {
        const data = await response.json();
        const field = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 80) : '';
        const country = field(data.country), city = field(data.city), region = field(data.region);
        if (data.success === true && (country || city)) {
          const parts = [country, region !== city ? region : '', city].filter(Boolean).map(arabicPlace);
          value = {
            location: [...new Set(parts)].join('، '),
            locationStatus: 'approximate',
            locationAccuracy: city ? 'city' : 'country',
            locationCountry: country,
            locationCountryCode: /^[A-Z]{2}$/.test(field(data.country_code)) ? field(data.country_code) : '',
            locationRegion: region,
            locationCity: city,
            networkProvider: field(data.connection?.isp) || field(data.connection?.org),
            networkAsn: Number.isInteger(data.connection?.asn) ? `AS${data.connection.asn}` : ''
          };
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
