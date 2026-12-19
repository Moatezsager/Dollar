import express from "express";
import { rates, history } from "../state";
import { appConfig } from "../config";
import { supabase, supabaseAnonKey } from "../db";
import { initializeRatesFromDB, fetchHistoryFromSupabase, recentChangesLog, getParallelUpdatedAt } from "../services/db.service";
import { publicApiLimiter, premiumApiLimiter, apiStats, recordApiRequest, developerOptionsLimiter, historyCapacityLimiter, premiumAuthFailureBlocked, recordPremiumAuthFailure } from "../middleware/security";
import { PUBLIC_API_STALE_MS } from '../../shared/developerApi';
import {
  authenticatePremium, premiumConfigured, checkKeyQuota, recordKeyUsage,
  filterRatesByScopes, notePremiumAuthFailure, noteQuotaExceeded,
} from "../services/developer-api.service";
import { obfuscateData } from "../utils/helpers";

const router = express.Router();

router.get("/config", (req: express.Request, res: express.Response) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.json({ terms: appConfig.terms });
});

router.get("/rates", async (req: express.Request, res: express.Response) => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    const force = req.query.refresh === 'true';
    await initializeRatesFromDB(force, true);
    if (res.headersSent || res.destroyed) return;
    res.json(obfuscateData(rates));
  } catch (err) {
    console.error("Error in /api/rates:", err);
    if (!res.headersSent && !res.destroyed) {
      res.set('Cache-Control', 'no-store').status(503).json({
        success: false,
        stale: true,
        error: 'RATES_UNAVAILABLE',
        lastUpdated: rates.lastUpdated || null,
        data: null,
      });
    }
  }
});

router.all("/public/rates", (req, res, next) => {
  if (req.method === 'OPTIONS') {
    return developerOptionsLimiter(req, res, () => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET');
      res.setHeader('Access-Control-Max-Age', '86400');
      res.status(204).end();
    });
  }
  const startTime = Date.now();
  apiStats.public.totalRequests++;
  res.on('finish', () => recordApiRequest('public', req, res.statusCode, Date.now() - startTime));
  next();
}, publicApiLimiter, (req: express.Request, res: express.Response) => {
  if (appConfig.apiConfig?.enabled === false) {
    res.set('Retry-After', '60').status(503).json({ success: false, error: 'API_DISABLED' });
    return;
  }

  // CORS Policy: Allow all origins, but only GET method
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  
  // Handle preflight OPTIONS request
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  // Restrict to GET method
  if (req.method !== 'GET') {
    res.set('Allow', 'GET, OPTIONS').status(405).json({ success: false, error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  try {
    const lastUpdated = getParallelUpdatedAt();
    const timestamp = Date.parse(lastUpdated || '');
    const valid = ['USD', 'EUR'].every(code => Number.isFinite(rates.parallel[code]) && rates.parallel[code] > 0);
    if (!valid || !Number.isFinite(timestamp) || timestamp > Date.now() + 60000) {
      return res.set('Retry-After', '60').status(503).json({ success: false, error: 'RATES_UNAVAILABLE', data: null, lastUpdated: null });
    }
    const isStale = Date.now() - timestamp > PUBLIC_API_STALE_MS;
    const publicData = {
      success: !isStale,
      stale: isStale,
      market: 'parallel',
      quoteCurrency: 'LYD',
      data: {
        USD: rates.parallel.USD,
        EUR: rates.parallel.EUR,
      },
      lastUpdated,
      lastChanged: Object.fromEntries(['USD', 'EUR'].map(code => {
        const time = Date.parse(rates.lastChanged.parallel[code] || '');
        return [code, Number.isFinite(time) && time <= Date.now() ? new Date(time).toISOString() : null];
      })),
      ...(isStale ? { error: 'STALE_RATES', warning: 'Latest saved parallel-market data is older than 12 hours.' } : {})
    };
    if (isStale) {
      res.set('Retry-After', '60');
    }
    res.status(isStale ? 503 : 200).json(publicData);
  } catch (err) {
    console.error("Error in /api/public/rates:", err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: "Internal Server Error" });
    }
  }
});

router.all("/premium/rates", (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  if (req.method === 'OPTIONS') {
    return developerOptionsLimiter(req, res, () => {
      res.setHeader('Access-Control-Max-Age', '86400');
      res.status(204).end();
    });
  }
  const startTime = Date.now();
  apiStats.premium.totalRequests++;
  res.on('finish', () => recordApiRequest('premium', req, res.statusCode, Date.now() - startTime));
  next();
}, premiumApiLimiter, async (req: express.Request, res: express.Response) => {
  if (req.method !== 'GET') {
    res.set('Allow', 'GET, OPTIONS').status(405).json({ success: false, error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const authHeader = req.headers.authorization;
  const match = typeof authHeader === 'string' ? /^Bearer ([^\s]+)$/i.exec(authHeader.trim()) : null;
  if (!match) {
    recordPremiumAuthFailure();
    notePremiumAuthFailure();
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return;
  }
  // Generated per-client keys (SHA-256 hashes in app_config) and the legacy
  // env PREMIUM_API_KEY (>= 32 chars) are both accepted; neither is exposed.
  const auth = authenticatePremium(match[1]);
  if (!auth) {
    if (!premiumConfigured()) {
      res.status(503).json({ success: false, error: 'PREMIUM_API_NOT_CONFIGURED' });
      return;
    }
    recordPremiumAuthFailure();
    notePremiumAuthFailure();
    if (premiumAuthFailureBlocked()) {
      res.set('Retry-After', '300').status(429).json({ success: false, error: 'RATE_LIMITED' });
      return;
    }
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }
  if (auth.kind === 'key') {
    const quota = checkKeyQuota(auth.record);
    res.set({
      'RateLimit-Limit': String(quota.limit),
      'RateLimit-Remaining': String(quota.remaining),
      'RateLimit-Reset': String(quota.retryAfterSeconds),
    });
    if (!quota.allowed) {
      noteQuotaExceeded(auth.record.name);
      res.set('Retry-After', String(quota.retryAfterSeconds))
        .status(429).json({ success: false, error: 'RATE_LIMITED', retryAfterSeconds: quota.retryAfterSeconds });
      return;
    }
  }
  recordKeyUsage(auth);

  try {
    if (!['USD', 'EUR'].every(code => Number.isFinite(rates.parallel[code]) && rates.parallel[code] > 0)) {
      await initializeRatesFromDB(false);
    }
    if (res.headersSent || res.destroyed) return;
    res.setHeader('Cache-Control', 'private, no-store');
    const updatedAt = Date.parse(getParallelUpdatedAt() || '');
    const hasPrices = ['USD', 'EUR'].every(code => Number.isFinite(rates.parallel[code]) && rates.parallel[code] > 0);
    if (!hasPrices || !Number.isFinite(updatedAt) || updatedAt > Date.now() + 60000) {
      return res.status(503).json({ success: false, error: 'RATES_UNAVAILABLE', data: null, lastUpdated: null });
    }
    const stale = Date.now() - updatedAt > PUBLIC_API_STALE_MS;
    res.status(stale ? 503 : 200).json({
      success: !stale,
      stale,
      ...(stale ? { error: 'STALE_RATES' } : {}),
      scopes: auth.scopes,
      data: filterRatesByScopes(rates, auth.scopes),
      lastUpdated: getParallelUpdatedAt()
    });
  } catch (err) {
    console.error("Error in /api/premium/rates:", err);
    if (!res.headersSent && !res.destroyed) {
      res.status(500).json({ success: false, error: "Internal Server Error" });
    }
  }
});

router.get("/recent-changes", async (req: express.Request, res: express.Response) => {
  if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
    try {
      const { data, error } = await supabase
        .from('price_changes_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (res.headersSent || res.destroyed) return;
        
      if (!error && data) {
        return res.json(data.map(d => ({
          id: d.id,
          currencyCode: d.currency_code,
          currencyName: d.currency_name,
          oldPrice: d.old_price,
          newPrice: d.new_price,
          source: d.source,
          timestamp: d.created_at
        })));
      }
    } catch (e) {
      console.error("Failed to fetch price changes from Supabase", e);
    }
  }
  if (res.headersSent || res.destroyed) return;
  res.json(recentChangesLog);
});

router.get("/history", historyCapacityLimiter, async (req: express.Request, res: express.Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const dbHistory = await fetchHistoryFromSupabase(true, true);
    if (res.headersSent || res.destroyed) return;
    res.json(obfuscateData(dbHistory));
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      res.status(503).json({ error: 'History temporarily unavailable' });
    }
  }
});

export default router;
