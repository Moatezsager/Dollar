import express from "express";
import crypto from "crypto";
import rateLimit, { MemoryStore, ipKeyGenerator } from "express-rate-limit";
import { PUBLIC_API_DEFAULTS, PUBLIC_API_BOUNDS, PUBLIC_API_CAPACITY } from '../../shared/developerApi';
import helmet from "helmet";
import { appConfig } from "../config";
import { visitorIp } from "../services/visitor-details.service";

export interface ApiStat {
  timestamp: string;
  ip: string;
  userAgent: string;
  method: string;
  kind: 'normal' | 'quota' | 'auth_fail' | 'method' | 'unavailable' | 'other';
  status: number;
  responseTime: number;
}

export type ApiKind = ApiStat['kind'];
const emptyKinds = () => ({ normal: 0, quota: 0, auth_fail: 0, method: 0, unavailable: 0, other: 0 });

export const apiStats = {
  public: {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    byKind: emptyKinds(),
    recentRequests: [] as ApiStat[]
  },
  premium: {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    byKind: emptyKinds(),
    recentRequests: [] as ApiStat[]
  },
  bannedIPsCount: 0
};

export function apiKindForStatus(status: number): ApiKind {
  if (status >= 200 && status < 300) return 'normal';
  if (status === 429) return 'quota';
  if (status === 401 || status === 403) return 'auth_fail';
  if (status === 405) return 'method';
  if (status === 503) return 'unavailable';
  return 'other';
}

export function recordApiRequest(bucket: 'public' | 'premium', req: express.Request, status: number, responseTime: number) {
  const stats = apiStats[bucket];
  const kind = apiKindForStatus(status);
  if (status >= 200 && status < 300) stats.successfulRequests++; else stats.failedRequests++;
  stats.byKind[kind]++;
  stats.recentRequests.unshift({
    timestamp: new Date().toISOString(),
    ip: req.ip || req.socket?.remoteAddress || 'Unknown',
    userAgent: String(req.headers['user-agent'] || 'Unknown').slice(0, 200),
    method: req.method,
    kind,
    status,
    responseTime,
  });
  if (stats.recentRequests.length > 100) stats.recentRequests.length = 100;
}

// Global brake on premium-key guessing across distributed IPs. Only failed
// authentication is counted; a valid key is never blocked by this guard.
let premiumAuthFailures: number[] = [];
export function premiumAuthFailureBlocked(now = Date.now()) {
  premiumAuthFailures = premiumAuthFailures.filter(t => now - t < 5 * 60 * 1000);
  return premiumAuthFailures.length >= 60;
}
export function recordPremiumAuthFailure(now = Date.now()) {
  premiumAuthFailures = premiumAuthFailures.filter(t => now - t < 5 * 60 * 1000);
  premiumAuthFailures.push(now);
}

export interface BanRecord {
  ip: string;
  reason: string;
  source: 'scan' | 'manual';
  createdAt: number;
  expiresAt: number;
}

// In-memory ban registry (as before): scan bans last 30 days, manual bans
// carry their own duration. A restart clears bans; nothing here writes to
// the database, so a scan flood cannot turn into a write flood.
export const bannedIPs = new Map<string, BanRecord>();
const MAX_BANNED_IPS = 10000;
export const SCAN_BAN_MS = 30 * 24 * 60 * 60 * 1000;

let lastBanCleanup = 0;
function pruneBannedIPs(now = Date.now(), force = false) {
  if (!force && now - lastBanCleanup < 60000) return;
  lastBanCleanup = now;
  for (const [ip, ban] of bannedIPs) {
    if (ban.expiresAt <= now) bannedIPs.delete(ip);
  }
  apiStats.bannedIPsCount = bannedIPs.size;
}

export function banIp(ip: string, reason: string, source: BanRecord['source'], durationMs: number): BanRecord {
  pruneBannedIPs(Date.now(), true);
  while (bannedIPs.size >= MAX_BANNED_IPS && !bannedIPs.has(ip)) {
    // Evict the oldest scan ban first; manual bans are deliberate.
    const oldestScan = [...bannedIPs.values()].find(ban => ban.source === 'scan');
    bannedIPs.delete(oldestScan?.ip ?? bannedIPs.keys().next().value!);
  }
  const now = Date.now();
  const existing = bannedIPs.get(ip);
  const record: BanRecord = {
    ip, reason: String(reason || 'Banned').slice(0, 200), source,
    createdAt: existing?.createdAt ?? now, expiresAt: now + durationMs,
  };
  bannedIPs.set(ip, record);
  apiStats.bannedIPsCount = bannedIPs.size;
  return record;
}

export function unbanIp(ip: string): boolean {
  const removed = bannedIPs.delete(ip);
  apiStats.bannedIPsCount = bannedIPs.size;
  return removed;
}

export function listBans() {
  pruneBannedIPs(Date.now(), true);
  return [...bannedIPs.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(ban => ({
      ip: ban.ip, reason: ban.reason, source: ban.source,
      createdAt: new Date(ban.createdAt).toISOString(),
      expiresAt: new Date(ban.expiresAt).toISOString(),
    }));
}

export const developerApiHeaders: express.RequestHandler = (_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Accept',
    'Access-Control-Expose-Headers': 'Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset' });
  next();
};

/**
 * Pin req.ip to the real visitor address (see visitorIp for the Render/
 * Cloudflare chain). Without this, Express `trust proxy` alone resolved
 * to the rotating Cloudflare edge address, so every per-IP rate limit,
 * ban and API quota was keyed on a shared edge IP: unrelated visitors
 * throttled/banned each other and one attacker rotated away freely.
 * Runs before every limiter and ban check.
 */
export const clientIpMiddleware = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
  const ip = visitorIp(req.headers, req.socket?.remoteAddress);
  if (ip) {
    Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    Object.defineProperty(req, 'ips', { value: [ip], configurable: true });
  }
  next();
};

export const ipBanMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  pruneBannedIPs();
  const ip = req.ip || req.socket.remoteAddress || '';
  const ban = ip ? bannedIPs.get(ip) : undefined;
  if (ban) {
    if (Date.now() < ban.expiresAt) {
      res.status(403).json({ success: false, error: "Your IP is temporarily banned due to excessive requests or suspicious activity." });
      return;
    }
    bannedIPs.delete(ip);
    apiStats.bannedIPsCount = bannedIPs.size;
  }
  next();
};

export const suspiciousRoutes = ['/.env', '/.git/', '/.aws/', '/wp-admin', '/wp-login.php', '/config.php', '/phpmyadmin'];
export const suspiciousActivityMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (suspiciousRoutes.some(route => req.path.toLowerCase().includes(route))) {
    const ip = req.ip || req.socket.remoteAddress || '';
    if (ip) {
      banIp(ip, `Suspicious route: ${req.path.slice(0, 120)}`, 'scan', SCAN_BAN_MS);
      console.warn(`[Security] Banned IP ${ip} for accessing suspicious route: ${req.path}`);
    }
    res.status(403).json({ success: false, error: "Suspicious activity detected. IP banned." });
    return;
  }
  next();
};

export const userAgentMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const ua = req.headers['user-agent'];
    if (!ua || ua.trim() === '' || ua.length < 5) {
      res.status(403).json({ success: false, error: "Valid User-Agent header is required." });
      return;
    }
  }
  next();
};

export const timeoutMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    // A handler that finishes after the timeout response (or a client
    // disconnect) must not throw ERR_HTTP_HEADERS_SENT trying to reply again.
    for (const method of ['json', 'send', 'sendStatus'] as const) {
      const original = (res as any)[method].bind(res);
      (res as any)[method] = (...args: any[]) => (res.headersSent || res.destroyed ? res : original(...args));
    }
    const requestPath = req.path;
    const limit = /^\/api\/internal\/admin\/(?:extract|fetch-essale|rates|telegram\/|weekly-harvest\/)/.test(req.path) ? 45000
      : ['/api/internal/weekly-harvest', '/api/internal/facebook-market-card'].includes(req.path) || req.path === '/api/internal/notify-rates-updated' && req.query.wait === 'true' ? 20000
      : /^\/api\/(?:internal\/admin\/)?push\//.test(req.path) || req.path.startsWith('/api/internal/admin/') || ['/api/history', '/api/cleanup-db'].includes(req.path) ? 15000 : 5000;
    res.setTimeout(limit, () => {
      if (!res.headersSent && !res.destroyed) {
        console.warn('[HTTP Timeout]', { method: req.method, path: requestPath, limitMs: limit });
        res.set('Cache-Control', 'no-store').status(408).json({ success: false, error: `Request Timeout (${limit / 1000}s limit exceeded)` });
      }
    });
  }
  next();
};

// Helmet configuration
export const helmetMiddleware = helmet({
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginOpenerPolicy: false,
  frameguard: false,
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", "blob:", "https://*.google.com", "https://*.gstatic.com", "https://*.facebook.com", "https://*.facebook.net", "https://*.fbcdn.net"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", "data:"],
      imgSrc: ["'self'", "data:", "https://flagcdn.com", "https://hatscripts.github.io", "https://picsum.photos", "https://*.supabase.co", "https://*.google.com", "https://*.gstatic.com", "https://*.facebook.com", "https://*.fbcdn.net"],
      connectSrc: ["'self'", "https://open.er-api.com", "https://t.me", "https://*.supabase.co", "wss:", "ws:", "https://*.google.com", "https://*.gstatic.com", "https://*.googleapis.com", "https://*.facebook.com", "https://*.fbcdn.net", "https://*.messenger.com"],
      frameAncestors: ["'self'", "https://*.facebook.com", "https://*.fbcdn.net", "https://*.messenger.com", "https://*.google.com", "https://*.corp.google.com"],
      workerSrc: ["'self'", "blob:"],
      scriptSrcAttr: ["'none'"],
      upgradeInsecureRequests: null,
    },
  },
});

export const permissionsPolicyMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
};

// Helper functions for Cron & Refresh Authorization
export function extractProvidedCronKey(req: express.Request): string | undefined {
  if (typeof req.headers['x-cron-key'] === 'string') return req.headers['x-cron-key'];
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.substring(7);
  return undefined;
}

export function isValidCronSecret(providedKey: unknown): boolean {
  if (typeof providedKey !== 'string' || !providedKey) {
    return false;
  }
  const cleanProvided = providedKey.trim();
  const knownKeys = [process.env.CRON_SECRET].filter(Boolean) as string[];

  for (const validKey of knownKeys) {
    try {
      const expectedBuffer = Buffer.from(validKey.trim(), 'utf8');
      const providedBuffer = Buffer.from(cleanProvided, 'utf8');
      if (expectedBuffer.length === providedBuffer.length && crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
        return true;
      }
    } catch (e) {}
  }

  return false;
}

// Rate limiters
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: "محاولات كثيرة جداً، يرجى المحاولة لاحقاً" },
  standardHeaders: true,
  legacyHeaders: false,
});

export const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    if (/^\/public\/rates\/?$/i.test(req.path)) return true;
    if (req.path === '/health' || req.path === '/ping' || req.path === '/version') return true;
    if (req.path.startsWith('/refresh-') || req.path === '/cleanup-db') {
      const key = extractProvidedCronKey(req);
      return isValidCronSecret(key);
    }
    return false;
  }
});

export const messageRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  message: { error: "لقد تجاوزت الحد المسموح به من الرسائل. يرجى المحاولة لاحقاً." }
});

export const cronParallelLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const key = extractProvidedCronKey(req);
    return isValidCronSecret(key);
  },
  handler: (req: express.Request, res: express.Response) => {
    const ip = req.ip || req.socket.remoteAddress;
    console.warn(`[Cron-RateLimit] Rate limit exceeded for /api/refresh-parallel from IP: ${ip}`);
    res.status(429).json({ success: false, error: "Too many requests. Please try again later." });
  }
});

export const cronOfficialLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const key = extractProvidedCronKey(req);
    return isValidCronSecret(key);
  },
  handler: (req: express.Request, res: express.Response) => {
    const ip = req.ip || req.socket.remoteAddress;
    console.warn(`[Cron-RateLimit] Rate limit exceeded for /api/refresh-official from IP: ${ip}`);
    res.status(429).json({ success: false, error: "Too many requests. Please try again later." });
  }
});

export const cronCleanupLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const key = extractProvidedCronKey(req);
    return isValidCronSecret(key);
  },
  handler: (req: express.Request, res: express.Response) => {
    const ip = req.ip || req.socket.remoteAddress;
    console.warn(`[Cron-RateLimit] Rate limit exceeded for /api/cleanup-db from IP: ${ip}`);
    res.status(429).json({ success: false, error: "Too many requests. Please try again later." });
  }
});

// CORS preflight is free for clients but not unbounded for the process.
export const developerOptionsLimiter = rateLimit({
  windowMs: 60000, limit: 240, keyGenerator: () => 'developer-options',
  standardHeaders: false, legacyHeaders: false,
  handler: (_req, res) => { res.set('Retry-After', '60').status(429).json({ success: false, error: 'API_BUSY' }); },
});

// History is the heaviest visitor read; cap the whole process, not just IPs.
export const historyCapacityLimiter = rateLimit({
  windowMs: 60000, limit: 30, keyGenerator: () => 'history',
  standardHeaders: false, legacyHeaders: false,
  handler: (_req, res) => { res.set('Retry-After', '60').status(429).json({ success: false, error: 'API_BUSY' }); },
});

export const premiumApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  handler: (req, res, next, options) => {
    res.status(options.statusCode).json({ success: false, error: `Too many requests. Please try again later.` });
  },
  standardHeaders: true,
  legacyHeaders: false,
});

export function getPublicApiConfig() {
  const config = appConfig.apiConfig;
  const bounded = (value: unknown, min: number, max: number, fallback: number) =>
    Number.isInteger(value) && Number(value) >= min && Number(value) <= max ? Number(value) : fallback;
  return {
    enabled: config?.enabled !== false,
    rateLimitWindowMs: bounded(config?.rateLimitWindowMs, PUBLIC_API_BOUNDS.minWindow, PUBLIC_API_BOUNDS.maxWindow, PUBLIC_API_DEFAULTS.rateLimitWindowMs),
    rateLimitMaxRequests: bounded(config?.rateLimitMaxRequests, PUBLIC_API_BOUNDS.minRequests, PUBLIC_API_BOUNDS.maxRequests, PUBLIC_API_DEFAULTS.rateLimitMaxRequests),
  };
}

let publicWindow = 0;
let publicStore: MemoryStore;
let publicLimiter: ReturnType<typeof rateLimit>;
const publicCapacityLimiter = rateLimit({
  windowMs: 60000, limit: PUBLIC_API_CAPACITY, keyGenerator: () => 'public-api',
  standardHeaders: false, legacyHeaders: false,
  handler: (_req, res) => {
    res.set('Retry-After', '60').status(429).json({ success: false, error: 'API_BUSY', message: 'Service capacity reached. Retry later.' });
  },
});

// Separate quotas protect the API without banning visitors from the rest of the site.
export const publicApiLimiter: express.RequestHandler = (req, res, next) => {
  publicCapacityLimiter(req, res, () => {
    const config = getPublicApiConfig();
    if (publicWindow !== config.rateLimitWindowMs) {
      publicStore?.shutdown();
      publicWindow = config.rateLimitWindowMs;
      publicStore = new MemoryStore();
      publicLimiter = rateLimit({ windowMs: publicWindow, store: publicStore,
        // Runtime settings rebuild this one limiter and shut down its previous store.
        validate: { creationStack: false },
        limit: () => getPublicApiConfig().rateLimitMaxRequests,
        standardHeaders: true, legacyHeaders: false,
        message: { success: false, error: 'RATE_LIMITED', message: 'Request quota exceeded. Respect Retry-After.' },
      });
    }
    const key = ipKeyGenerator(req.ip || req.socket.remoteAddress || 'unknown');
    if (publicStore.current.size + publicStore.previous.size >= 10000 &&
        !publicStore.current.has(key) && !publicStore.previous.has(key)) {
      res.set('Retry-After', '60').status(503).json({ success: false, error: 'API_BUSY' });
      return;
    }
    publicLimiter(req, res, next);
  });
};
