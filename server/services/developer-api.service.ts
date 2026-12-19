import crypto from 'node:crypto';
import { appConfig, saveConfigToSupabase } from '../config';
import { sendCriticalErrorAlert } from './alert.service';
import type { Rates } from '../types';

/**
 * Developer-API keys, per-key quota and alerts (2026-12-19).
 *
 * Storage: `app_config.config.developerApi` — no new table/SQL. Only the
 * SHA-256 hash of a generated key is ever stored; the plaintext is returned
 * once at creation and never logged or exposed again (the whole
 * `developerApi` block is stripped from admin-safe config responses).
 * The legacy env `PREMIUM_API_KEY` (>= 32 chars) keeps working alongside
 * generated keys and is listed as a `legacy` pseudo-key without its value.
 *
 * Resource discipline (free tier): authentication is an in-memory hash
 * lookup, quota windows are in-memory, and lastUsedAt/requestCount are
 * aggregated in memory and flushed to app_config at most once a minute.
 */

export const API_KEY_SCOPES = ['parallel', 'official', 'gold', 'transfers'] as const;
export type ApiKeyScope = typeof API_KEY_SCOPES[number];

const SCOPE_ALIASES: Record<string, ApiKeyScope[]> = {
  parallel: ['parallel'], official: ['official'], gold: ['gold'], metals: ['gold'],
  transfers: ['transfers'], transfer: ['transfers'], all: [...API_KEY_SCOPES],
};

const MAX_KEYS = 500;
const MAX_ALERTS = 100;
const ALERT_WINDOW_MS = 5 * 60 * 1000;
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const USAGE_FLUSH_MS = 60 * 1000;

type KeyRecord = NonNullable<typeof appConfig.developerApi>['keys'][number];
type AlertRecord = NonNullable<typeof appConfig.developerApi>['alerts'][number];
export type AlertConfig = NonNullable<typeof appConfig.developerApi>['alertConfig'];

export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  enabled: true, authFailureThreshold: 20, quotaThreshold: 10, expiryWarningDays: 7,
};

const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

export function normalizeScopes(input: unknown): ApiKeyScope[] | null {
  if (!Array.isArray(input) || !input.length || input.length > 8) return null;
  const scopes = new Set<ApiKeyScope>();
  for (const item of input) {
    const mapped = typeof item === 'string' ? SCOPE_ALIASES[item.trim().toLowerCase()] : undefined;
    if (!mapped) return null;
    mapped.forEach(scope => scopes.add(scope));
  }
  return API_KEY_SCOPES.filter(scope => scopes.has(scope));
}

function sanitizeAlertConfig(raw: any): AlertConfig {
  const bounded = (value: unknown, min: number, max: number, fallback: number) =>
    Number.isInteger(value) && Number(value) >= min && Number(value) <= max ? Number(value) : fallback;
  return {
    enabled: raw?.enabled !== false,
    authFailureThreshold: bounded(raw?.authFailureThreshold, 1, 1000, DEFAULT_ALERT_CONFIG.authFailureThreshold),
    quotaThreshold: bounded(raw?.quotaThreshold, 1, 1000, DEFAULT_ALERT_CONFIG.quotaThreshold),
    expiryWarningDays: bounded(raw?.expiryWarningDays, 0, 90, DEFAULT_ALERT_CONFIG.expiryWarningDays),
  };
}

/** Lazily create + defensively sanitize the stored block (loaded JSON is untrusted). */
const sanitizedBlocks = new WeakSet<object>();

function store() {
  const raw: any = appConfig.developerApi;
  if (raw && typeof raw === 'object' && sanitizedBlocks.has(raw)) return raw;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.keys) || !Array.isArray(raw.alerts) || !raw.alertConfig) {
    appConfig.developerApi = {
      keys: Array.isArray(raw?.keys) ? raw.keys : [],
      alerts: Array.isArray(raw?.alerts) ? raw.alerts : [],
      alertConfig: sanitizeAlertConfig(raw?.alertConfig),
    };
  }
  const block = appConfig.developerApi!;
  block.keys = block.keys.filter((key: any) => key && typeof key.id === 'string' && typeof key.hash === 'string' &&
    /^[a-f0-9]{64}$/.test(key.hash)).slice(-MAX_KEYS).map((key: any) => ({
      id: key.id.slice(0, 64),
      name: String(key.name || 'API key').slice(0, 80),
      hash: key.hash,
      scopes: normalizeScopes(key.scopes) || [...API_KEY_SCOPES],
      quotaPerMinute: Number.isInteger(key.quotaPerMinute) && key.quotaPerMinute >= 1 && key.quotaPerMinute <= 10000
        ? key.quotaPerMinute : 60,
      expiresAt: isoOrNull(key.expiresAt),
      createdAt: isoOrNull(key.createdAt) || new Date().toISOString(),
      lastUsedAt: isoOrNull(key.lastUsedAt),
      revokedAt: isoOrNull(key.revokedAt),
      requestCount: Number.isInteger(key.requestCount) && key.requestCount >= 0 ? key.requestCount : 0,
      expiryWarnedAt: isoOrNull(key.expiryWarnedAt),
    }));
  block.alerts = block.alerts.filter((alert: any) => alert && typeof alert.id === 'string' &&
    typeof alert.type === 'string' && typeof alert.message === 'string').slice(-MAX_ALERTS).map((alert: any) => ({
      id: alert.id.slice(0, 64), type: alert.type.slice(0, 40), message: alert.message.slice(0, 500),
      createdAt: isoOrNull(alert.createdAt) || new Date().toISOString(), acknowledged: alert.acknowledged === true,
    }));
  block.alertConfig = sanitizeAlertConfig(block.alertConfig);
  sanitizedBlocks.add(block);
  return block;
}

const hashKey = (plaintext: string) => crypto.createHash('sha256').update(plaintext).digest('hex');

export function legacyPremiumKey(): string | null {
  const configured = process.env.PREMIUM_API_KEY;
  return configured && configured.length >= 32 ? configured : null;
}

const isActive = (key: KeyRecord, now = Date.now()) =>
  !key.revokedAt && (!key.expiresAt || Date.parse(key.expiresAt) > now);

// Legacy usage is process-local only; the env key has no stored record.
const legacyUsage = { lastUsedAt: null as string | null, requestCount: 0 };

export function keyMeta(key: KeyRecord) {
  return {
    id: key.id, name: key.name, scopes: key.scopes, quotaPerMinute: key.quotaPerMinute,
    expiresAt: key.expiresAt, createdAt: key.createdAt, lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt, requestCount: key.requestCount,
  };
}

export function listApiKeys() {
  const block = store();
  const keys: any[] = block.keys.map(keyMeta);
  if (legacyPremiumKey()) {
    keys.unshift({
      id: 'legacy', name: 'PREMIUM_API_KEY (legacy)', scopes: [...API_KEY_SCOPES],
      quotaPerMinute: null, expiresAt: null, createdAt: null,
      lastUsedAt: legacyUsage.lastUsedAt, revokedAt: null,
      requestCount: legacyUsage.requestCount, legacy: true,
    });
  }
  return keys;
}

export async function createApiKey(input: any): Promise<
  { ok: true; key: string; apiKey: ReturnType<typeof keyMeta>; persisted: boolean } |
  { ok: false; error: string }> {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const scopes = normalizeScopes(input?.scopes);
  const quotaPerMinute = input?.quotaPerMinute === undefined ? 60 : input.quotaPerMinute;
  const expiresAt = input?.expiresAt === undefined || input?.expiresAt === null ? null : isoOrNull(input.expiresAt);
  if (!name || name.length > 80) return { ok: false, error: 'اسم المفتاح مطلوب (حتى 80 حرفاً).' };
  if (!scopes) return { ok: false, error: `النطاقات غير صالحة. المسموح: ${API_KEY_SCOPES.join(', ')}.` };
  if (!Number.isInteger(quotaPerMinute) || quotaPerMinute < 1 || quotaPerMinute > 10000) {
    return { ok: false, error: 'الحصة في الدقيقة يجب أن تكون عدداً صحيحاً من 1 إلى 10000.' };
  }
  if (input?.expiresAt !== undefined && input?.expiresAt !== null && !expiresAt) {
    return { ok: false, error: 'تاريخ الانتهاء غير صالح.' };
  }
  const block = store();
  if (block.keys.filter(key => isActive(key)).length >= MAX_KEYS) {
    return { ok: false, error: 'بلغ عدد المفاتيح الفعالة الحد الأقصى.' };
  }
  const plaintext = 'dinar_' + crypto.randomBytes(32).toString('base64url');
  const record: KeyRecord = {
    id: crypto.randomUUID(), name, hash: hashKey(plaintext), scopes, quotaPerMinute,
    expiresAt, createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null,
    requestCount: 0, expiryWarnedAt: null,
  };
  block.keys.push(record);
  // Drop oldest revoked/expired records first; active keys are never pruned.
  while (block.keys.length > MAX_KEYS) {
    const index = block.keys.findIndex(key => !isActive(key) && key.id !== record.id);
    if (index < 0) break;
    block.keys.splice(index, 1);
  }
  const persisted = await saveConfigToSupabase(appConfig);
  return { ok: true, key: plaintext, apiKey: keyMeta(record), persisted };
}

export async function revokeApiKey(id: string) {
  if (id === 'legacy') return { ok: false as const, status: 400, error: 'المفتاح البيئي القديم يُدار من متغير PREMIUM_API_KEY في Render، لا من هنا.' };
  const block = store();
  const record = block.keys.find(key => key.id === id);
  if (!record) return { ok: false as const, status: 404, error: 'المفتاح غير موجود.' };
  if (!record.revokedAt) record.revokedAt = new Date().toISOString();
  quotaWindows.delete(record.id);
  const persisted = await saveConfigToSupabase(appConfig);
  return { ok: true as const, apiKey: keyMeta(record), persisted };
}

export type PremiumAuth =
  | { kind: 'legacy'; scopes: ApiKeyScope[] }
  | { kind: 'key'; scopes: ApiKeyScope[]; record: KeyRecord };

export function premiumConfigured(): boolean {
  return !!legacyPremiumKey() || store().keys.some(key => isActive(key));
}

export function authenticatePremium(provided: string): PremiumAuth | null {
  const legacy = legacyPremiumKey();
  if (legacy && crypto.timingSafeEqual(
    crypto.createHash('sha256').update(provided).digest(),
    crypto.createHash('sha256').update(legacy).digest())) {
    return { kind: 'legacy', scopes: [...API_KEY_SCOPES] };
  }
  const record = store().keys.find(key => key.hash === hashKey(provided));
  if (!record || !isActive(record)) return null;
  return { kind: 'key', scopes: record.scopes as ApiKeyScope[], record };
}

// ---- Per-key quota (in-memory fixed minute window) ----
const quotaWindows = new Map<string, { windowStart: number; count: number }>();

export function checkKeyQuota(record: KeyRecord, now = Date.now()) {
  let window = quotaWindows.get(record.id);
  if (!window || now - window.windowStart >= 60000) {
    window = { windowStart: now, count: 0 };
    quotaWindows.set(record.id, window);
    if (quotaWindows.size > MAX_KEYS) {
      for (const [id, value] of quotaWindows) if (now - value.windowStart >= 60000) quotaWindows.delete(id);
    }
  }
  window.count++;
  return {
    allowed: window.count <= record.quotaPerMinute,
    limit: record.quotaPerMinute,
    remaining: Math.max(0, record.quotaPerMinute - window.count),
    retryAfterSeconds: Math.max(1, Math.ceil((window.windowStart + 60000 - now) / 1000)),
  };
}

// ---- Usage aggregation: memory first, one config flush per minute at most ----
let usageDirty = false;
let lastUsageFlush = Date.now();

export function recordKeyUsage(auth: PremiumAuth) {
  const now = new Date().toISOString();
  if (auth.kind === 'legacy') {
    legacyUsage.lastUsedAt = now;
    legacyUsage.requestCount++;
    return;
  }
  auth.record.lastUsedAt = now;
  auth.record.requestCount++;
  usageDirty = true;
  if (Date.now() - lastUsageFlush >= USAGE_FLUSH_MS) void flushKeyUsage();
}

export async function flushKeyUsage(): Promise<boolean> {
  if (!usageDirty) return true;
  usageDirty = false;
  lastUsageFlush = Date.now();
  const persisted = await saveConfigToSupabase(appConfig);
  if (!persisted) usageDirty = true; // retry on the next minute tick
  return persisted;
}

const usageTimer = setInterval(() => { void flushKeyUsage(); }, USAGE_FLUSH_MS);
usageTimer.unref?.();

// ---- Scope filtering over the real rates shape ----
const TRANSFER_CODES = new Set(['USD_TR', 'USD_AE', 'USD_CN']);
export function codeScope(code: string): ApiKeyScope {
  if (code.startsWith('GOLD_') || code.startsWith('SILVER_')) return 'gold';
  if (TRANSFER_CODES.has(code)) return 'transfers';
  return 'parallel';
}

const filterMap = (map: Record<string, any> | undefined, scopes: ApiKeyScope[]) =>
  Object.fromEntries(Object.entries(map || {}).filter(([code]) => scopes.includes(codeScope(code))));

export function filterRatesByScopes(rates: Rates, scopes: ApiKeyScope[]): Partial<Rates> {
  if (API_KEY_SCOPES.every(scope => scopes.includes(scope))) return rates;
  const filtered: any = { lastUpdated: rates.lastUpdated, lastChanged: {} };
  if (scopes.includes('official')) {
    filtered.official = { ...(rates.official || {}) };
    filtered.previousOfficial = { ...(rates.previousOfficial || {}) };
    filtered.lastChanged.official = { ...(rates.lastChanged?.official || {}) };
  }
  if (scopes.some(scope => scope !== 'official')) {
    filtered.parallel = filterMap(rates.parallel, scopes);
    filtered.previousParallel = filterMap(rates.previousParallel, scopes);
    filtered.lastChanged.parallel = filterMap(rates.lastChanged?.parallel, scopes);
  }
  return filtered;
}

// ---- Alerts: stored in app_config, aggregated, cooled down, Telegram via
// the existing Dollar admin-alert mechanism (sendCriticalErrorAlert). ----
const alertWindows: Record<'auth' | 'quota', number[]> = { auth: [], quota: [] };
const alertCooldownUntil = new Map<string, number>();

async function raiseAlert(type: string, message: string, cooldownKey = type): Promise<AlertRecord | null> {
  const block = store();
  if (!block.alertConfig.enabled) return null;
  const now = Date.now();
  if ((alertCooldownUntil.get(cooldownKey) || 0) > now) return null;
  alertCooldownUntil.set(cooldownKey, now + ALERT_COOLDOWN_MS);
  const alert: AlertRecord = {
    id: crypto.randomUUID(), type, message, createdAt: new Date(now).toISOString(), acknowledged: false,
  };
  block.alerts.push(alert);
  if (block.alerts.length > MAX_ALERTS) block.alerts = block.alerts.slice(-MAX_ALERTS);
  await saveConfigToSupabase(appConfig);
  // Fire-and-forget: the alert is already stored for the dashboard/app even
  // when Telegram delivery is unavailable; its own dedupe also applies.
  void sendCriticalErrorAlert({
    title: 'تنبيه واجهة المطورين API', context: `developer-api:${type}`,
    severity: 'security', description: message,
    actionHint: 'راجع قسم واجهة المطورين في لوحة الإدارة (المفاتيح/الحظر/التنبيهات).',
  }).catch(() => false);
  return alert;
}

function noteWindowEvent(kind: 'auth' | 'quota', threshold: number, type: string, message: (count: number) => string) {
  const now = Date.now();
  alertWindows[kind] = alertWindows[kind].filter(time => now - time < ALERT_WINDOW_MS);
  alertWindows[kind].push(now);
  if (alertWindows[kind].length >= threshold) void raiseAlert(type, message(alertWindows[kind].length));
}

export function notePremiumAuthFailure() {
  const { authFailureThreshold } = store().alertConfig;
  noteWindowEvent('auth', authFailureThreshold, 'auth_failure_wave',
    count => `موجة فشل مصادقة على /api/premium/rates: ${count} محاولة فاشلة خلال 5 دقائق.`);
}

export function noteQuotaExceeded(keyName: string) {
  const { quotaThreshold } = store().alertConfig;
  noteWindowEvent('quota', quotaThreshold, 'quota_exceeded',
    count => `تجاوزات حصة متكررة في واجهة المطورين: ${count} رفض حصة خلال 5 دقائق (آخرها مفتاح «${keyName.slice(0, 80)}»).`);
}

/** One warning per key when it enters the configured expiry window. */
export async function checkExpiryWarnings(): Promise<void> {
  const block = store();
  const { expiryWarningDays } = block.alertConfig;
  if (!block.alertConfig.enabled || expiryWarningDays <= 0) return;
  const now = Date.now();
  for (const key of block.keys) {
    if (!isActive(key, now) || !key.expiresAt || key.expiryWarnedAt) continue;
    const remainingMs = Date.parse(key.expiresAt) - now;
    if (remainingMs <= expiryWarningDays * 24 * 60 * 60 * 1000) {
      key.expiryWarnedAt = new Date(now).toISOString();
      const days = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
      await raiseAlert('key_expiring',
        `مفتاح API «${key.name}» ينتهي خلال ${days} يوم (${key.expiresAt}).`, `key_expiring:${key.id}`);
    }
  }
}

export async function listApiAlerts() {
  await checkExpiryWarnings();
  const block = store();
  return { alerts: [...block.alerts].reverse(), config: { ...block.alertConfig } };
}

export async function updateAlertConfig(input: any) {
  const allowed = ['enabled', 'authFailureThreshold', 'quotaThreshold', 'expiryWarningDays'];
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !allowed.includes(key)) || !Object.keys(input).length ||
      (input.enabled !== undefined && typeof input.enabled !== 'boolean') ||
      (input.authFailureThreshold !== undefined && (!Number.isInteger(input.authFailureThreshold) || input.authFailureThreshold < 1 || input.authFailureThreshold > 1000)) ||
      (input.quotaThreshold !== undefined && (!Number.isInteger(input.quotaThreshold) || input.quotaThreshold < 1 || input.quotaThreshold > 1000)) ||
      (input.expiryWarningDays !== undefined && (!Number.isInteger(input.expiryWarningDays) || input.expiryWarningDays < 0 || input.expiryWarningDays > 90))) {
    return { ok: false as const, error: 'إعدادات تنبيه غير صالحة.' };
  }
  const block = store();
  block.alertConfig = { ...block.alertConfig, ...input };
  const persisted = await saveConfigToSupabase(appConfig);
  return { ok: true as const, config: { ...block.alertConfig }, persisted };
}

export async function acknowledgeAlert(id: string) {
  const block = store();
  const alert = block.alerts.find(item => item.id === id);
  if (!alert) return { ok: false as const, error: 'التنبيه غير موجود.' };
  alert.acknowledged = true;
  const persisted = await saveConfigToSupabase(appConfig);
  return { ok: true as const, alert: { ...alert }, persisted };
}

export function developerApiCounts() {
  const block = store();
  return {
    keysCount: block.keys.length,
    activeKeys: block.keys.filter(key => isActive(key)).length,
    alertsUnacked: block.alerts.filter(alert => !alert.acknowledged).length,
  };
}
