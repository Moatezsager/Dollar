const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const http = require('node:http');
const express = require('express');
const { build } = require('esbuild');

async function main() {
  let databaseReads = 0;
  globalThis.__apiFixture = {
    config: { apiConfig: { enabled: true, rateLimitWindowMs: 60000, rateLimitMaxRequests: 120 } },
    rates: { parallel: { USD: 9.87, EUR: 10.91, GBP: 12.1, USD_CHECKS: 10.4, USD_TR: 10.2, GOLD_CAST_18: 900, SILVER_BAR: 12 }, official: { USD: 6.4, EUR: 7.1 }, previousParallel: { USD: 9.8, GOLD_CAST_18: 890, USD_TR: 10.1 }, previousOfficial: { USD: 6.39 }, lastUpdated: new Date().toISOString(), lastChanged: { parallel: { USD: new Date().toISOString(), GOLD_CAST_18: new Date().toISOString() }, official: { USD: new Date().toISOString() } } },
    updatedAt: new Date().toISOString(), persisted: true, history: Array.from({ length: 151 }, (_, i) => ({ time: i })),
    read: () => { databaseReads++; }, saves: 0,
  };
  const f = globalThis.__apiFixture;
  const mocks = {
    config: 'export const appConfig = globalThis.__apiFixture.config; export const getAdminSafeConfig = () => ({ ...appConfig }); export const updateAppConfig = c => Object.assign(appConfig,c); export const saveConfigToSupabase = async () => { globalThis.__apiFixture.saves++; return globalThis.__apiFixture.persisted; };',
    state: 'export const rates = globalThis.__apiFixture.rates; export const history = []; export const serverStartTime = new Date();',
    db: 'export const supabase = null; export const supabaseAnonKey = "";',
    'db.service': 'export const getParallelUpdatedAt = () => globalThis.__apiFixture.updatedAt; export const initializeRatesFromDB = async () => globalThis.__apiFixture.read(); export const fetchHistoryFromSupabase = async () => globalThis.__apiFixture.history; export const recentChangesLog = [];',
    'social.service': 'export const facebookBroadcastStatus = {}; export const telegramBroadcastStatus = {};',
    helpers: 'export const obfuscateData = value => value;',
  };
  const result = await build({ stdin: { contents: `
    export {default as routes} from './server/routes/rates.routes';
    export * from './server/middleware/security';
    export * from './server/middleware/auth';
    export * from './server/routes/admin/config.routes';
  `, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolated-api', setup(plugin) {
      plugin.onResolve({ filter: /^\./ }, args => {
        const name = path.basename(args.path); if (mocks[name]) return { path: name, namespace: 'fixture' };
      });
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
    } }] });
  const mod = new Module(path.join(process.cwd(), 'tests/api-fixture.cjs'), module);
  mod.filename = mod.id; mod.paths = module.paths; mod._compile(result.outputFiles[0].text, mod.filename);
  const api = mod.exports;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(['/api/public/rates', '/api/premium/rates'], api.developerApiHeaders);
  app.use(api.ipBanMiddleware, api.suspiciousActivityMiddleware, api.userAgentMiddleware);
  app.use('/api', api.apiLimiter);
  process.env.WORKER_INTERNAL_SECRET = 'fixture-internal-secret';
  app.use('/api/internal/admin', api.requireWorkerSecret, api.createAdminConfigRouter({ apiStats: api.apiStats }));
  app.use('/api', api.routes);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = { 'User-Agent': 'Dollar-API-Test/1.0', 'Content-Type': 'application/json' };
  const originalCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'fixture-cron-secret-1234';
  assert(api.isValidCronSecret('fixture-cron-secret-1234'));
  assert(!api.isValidCronSecret('fixture-cron-secret-1234x'), 'Cron secrets must match exactly');
  let isolatedIPs = true, address = 0;
  const get = (suffix = '', options = {}) => fetch(base + '/api/public/rates' + suffix, {
    headers: { ...headers, 'X-Forwarded-For': isolatedIPs ? '198.51.100.' + (++address) : '127.0.0.1' }, ...options });
  const originalPremium = process.env.PREMIUM_API_KEY;
  try {
    const history = await fetch(base + '/api/history', { headers });
    assert.equal((await history.json()).length, 151, 'HTTP history must not truncate the month to 120 observations');
    let response = await get();
    let data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('ratelimit-limit'), '5', 'Old high settings are capped by the new conservative policy');
    assert.deepEqual(data.data, { USD: 9.87, EUR: 10.91 });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(data.lastUpdated, f.updatedAt);
    assert.equal(data.lastChanged.EUR, null);
    f.rates.parallel.USD = 9.88;
    response = await get('?refresh=true&currency=GBP');
    assert.deepEqual((await response.json()).data, { USD: 9.88, EUR: 10.91 }, 'Fresh in-memory update, strict currency allowlist');
    assert.equal(databaseReads, 0, 'Public requests never trigger database/source work');
    f.updatedAt = new Date(Date.now() - 13 * 3600000).toISOString();
    response = await get(); data = await response.json();
    assert.equal(response.status, 503); assert.equal(data.stale, true);
    assert.equal(data.lastUpdated, f.updatedAt, 'A new official/global timestamp cannot hide stale parallel data');
    for (const timestamp of [null, 'invalid', new Date(Date.now() + 120000).toISOString()]) {
      f.updatedAt = timestamp; response = await get(); assert.equal(response.status, 503);
      assert.equal((await response.json()).data, null);
    }
    f.updatedAt = new Date().toISOString();
    for (const value of [undefined, 0, -1, NaN, Infinity]) {
      f.rates.parallel.EUR = value; response = await get();
      assert.equal(response.status, 503); assert.equal((await response.json()).data, null);
    }
    f.rates.parallel.EUR = 10.91;
    response = await get('', { method: 'POST', headers });
    assert.equal(response.status, 405); assert.match(response.headers.get('allow'), /GET/);
    response = await get('', { method: 'OPTIONS', headers });
    assert.equal(response.status, 204); assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal((await get('', { headers: { 'User-Agent': 'node' } })).status, 403);
    f.config.apiConfig.enabled = false;
    assert.equal((await get()).status, 503);
    f.config.apiConfig.enabled = true;
    const admin = body => fetch(base + '/api/internal/admin/api-config', { method: 'POST', headers: { ...headers, 'x-worker-secret': 'fixture-internal-secret' }, body: JSON.stringify(body) });
    assert.equal((await fetch(base + '/api/internal/admin/api-stats', { headers })).status, 401);
    for (const body of [{}, { enabled: 'true', rateLimitWindowMs: 60000, rateLimitMaxRequests: 20 },
      { enabled: true, rateLimitWindowMs: 0, rateLimitMaxRequests: 20 },
      { enabled: true, rateLimitWindowMs: 60000, rateLimitMaxRequests: 6 },
      { enabled: true, rateLimitWindowMs: 60000, rateLimitMaxRequests: 20, premiumApiKeys: ['injected'] }]) {
      assert.equal((await admin(body)).status, 400);
    }
    isolatedIPs = false;
    response = await admin({ enabled: true, rateLimitWindowMs: 120000, rateLimitMaxRequests: 2 });
    assert.equal(response.status, 200); assert.equal((await response.json()).persisted, true);
    assert.equal((await get()).status, 200); assert.equal((await get()).status, 200);
    assert.equal((await get('', { method: 'OPTIONS', headers })).status, 204, 'CORS preflight does not consume quota');
    response = await get('', { headers: { ...headers, 'X-Forwarded-For': '198.51.100.8, 127.0.0.1' } });
    assert.equal(response.status, 429, 'Spoofing a leftmost proxy address cannot evade the quota');
    assert(Number(response.headers.get('retry-after')) > 0);
    assert.equal(response.headers.get('access-control-allow-origin'), '*', 'Browser clients can read limit failures');
    assert.equal(api.bannedIPs.size, 0, 'API quota does not ban the entire site');
    assert.equal((await fetch(base + '/api/config', { headers })).status, 200);
    f.persisted = false;
    response = await admin({ enabled: true, rateLimitWindowMs: 120000, rateLimitMaxRequests: 4 });
    assert.equal((await response.json()).persisted, false);
    assert.equal((await get()).status, 200, 'Limit changes apply without restarting or resetting the window');
    assert.equal((await get()).status, 429, 'Existing request counts are preserved when the max changes');
    delete process.env.PREMIUM_API_KEY;
    response = await fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer premium-test-key-12345-fixture-padding-0123456789' } });
    assert.equal(response.status, 503, 'No built-in premium credential');
    process.env.PREMIUM_API_KEY = 'fixture-private-key-fixture-padding-0123456789';
    response = await fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer wrong' } });
    assert.equal(response.status, 403);
    response = await fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer fixture-private-key-fixture-padding-0123456789' } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    f.updatedAt = new Date(Date.now() - 13 * 3600000).toISOString();
    response = await fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer fixture-private-key-fixture-padding-0123456789' } });
    assert.equal(response.status, 503, 'Premium does not sell stale data as fresh');
    assert.equal((await response.json()).stale, true);
    f.updatedAt = new Date().toISOString();
    for (let i = 0; i < 110; i++) await get();
    assert.equal(api.apiStats.public.recentRequests.length, 100);
    assert.equal(api.apiStats.public.totalRequests, api.apiStats.public.successfulRequests + api.apiStats.public.failedRequests);
    assert(api.apiStats.public.recentRequests.some(row => row.status === 429));
    for (let i = 0; i < 121; i++) await get();
    response = await get('', { headers: { ...headers, 'X-Forwarded-For': '198.51.100.99' } });
    assert.equal(response.status, 429);
    assert.equal((await response.json()).error, 'API_BUSY', 'Aggregate ceiling protects against distributed requests');
    assert(Number(response.headers.get('retry-after')) > 0);
    assert.equal((await fetch(base + '/api/config', { headers })).status, 200, 'Aggregate API pressure does not block the website');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert(api.apiStats.premium.byKind.auth_fail >= 1, 'Premium auth failures are classified');
    assert(api.apiStats.public.byKind.quota > 0, 'Public quota rejections are classified');
    assert(api.apiStats.premium.recentRequests.every(row => row.userAgent.length <= 200 && row.method && row.kind), 'Premium log rows are bounded and classified');

    // ---- Generated API keys, scopes, quota, bans, alerts ----
    process.env.PREMIUM_API_KEY = 'fixture-premium-key-0123456789abcdef';
    const internal = (path, body) => fetch(base + '/api/internal/admin/' + path, body === undefined
      ? { headers: { ...headers, 'x-worker-secret': 'fixture-internal-secret' } }
      : { method: 'POST', headers: { ...headers, 'x-worker-secret': 'fixture-internal-secret' }, body: JSON.stringify(body) });
    const premium = key => fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer ' + key } });

    assert.equal((await fetch(base + '/api/internal/admin/api-keys', { headers })).status, 401, 'Key admin needs the internal secret');
    response = await internal('api-keys');
    data = await response.json();
    assert.equal(data.success, true);
    assert(data.availableScopes.includes('gold') && data.availableScopes.includes('transfers'));
    assert(data.keys.some(key => key.id === 'legacy' && key.legacy), 'Legacy env key is listed without its value');
    assert(!JSON.stringify(data).includes(process.env.PREMIUM_API_KEY), 'Legacy value never exposed');

    for (const body of [{ scopes: ['parallel'] }, { name: 'x', scopes: ['nope'] },
      { name: 'x', scopes: [] }, { name: 'x', scopes: ['parallel'], quotaPerMinute: 0 },
      { name: 'x', scopes: ['parallel'], expiresAt: 'not-a-date' }]) {
      assert.equal((await internal('api-keys', body)).status, 400, 'Invalid key creation rejected');
    }
    response = await internal('api-keys', { name: 'عميل ذهب', scopes: ['gold'], quotaPerMinute: 50, expiresAt: null });
    data = await response.json();
    assert.equal(response.status, 200); assert.equal(data.success, true);
    const goldKey = data.key, goldMeta = data.apiKey;
    assert(goldKey.length >= 32 && goldMeta.id && goldMeta.requestCount === 0 && goldMeta.revokedAt === null);
    assert(!('hash' in goldMeta), 'Hash never returned');
    assert(!JSON.stringify(f.config).includes(goldKey), 'Plaintext key is never stored in app_config');
    assert(/^[a-f0-9]{64}$/.test(f.config.developerApi.keys.find(key => key.id === goldMeta.id).hash), 'Only SHA-256 hash stored');

    const savesBeforeUse = f.saves;
    response = await premium(goldKey); data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(data.data.parallel).sort(), ['GOLD_CAST_18', 'SILVER_BAR'], 'Gold scope returns metals only');
    assert.equal(data.data.official, undefined, 'Gold scope hides official');
    assert.equal(data.data.previousParallel.USD, undefined);
    response = await premium(goldKey); assert.equal(response.status, 200);
    assert.equal(f.saves, savesBeforeUse, 'Usage is aggregated in memory, not written per request');

    response = await internal('api-keys', { name: 'parallel client', scopes: ['parallel', 'official'], quotaPerMinute: 50 });
    const parallelKey = (await response.json()).key;
    response = await premium(parallelKey); data = await response.json();
    assert.equal(data.data.parallel.USD, 9.88);
    assert.equal(data.data.parallel.GOLD_CAST_18, undefined, 'Parallel scope hides gold');
    assert.equal(data.data.parallel.USD_TR, undefined, 'Parallel scope hides transfers');
    assert.equal(data.data.official.USD, 6.4);
    response = await premium(process.env.PREMIUM_API_KEY); data = await response.json();
    assert.equal(data.data.parallel.GOLD_CAST_18, 900, 'Legacy key keeps full access');

    // Quota: 2/minute key, third request is 429 with Retry-After.
    response = await internal('api-keys', { name: 'quota client', scopes: ['all'], quotaPerMinute: 2 });
    const quotaMeta = (await response.json());
    assert.equal((await premium(quotaMeta.key)).status, 200);
    assert.equal((await premium(quotaMeta.key)).status, 200);
    response = await premium(quotaMeta.key);
    assert.equal(response.status, 429); assert(Number(response.headers.get('retry-after')) > 0);
    assert.equal((await response.json()).error, 'RATE_LIMITED');

    // Expiry + revoke are immediate.
    response = await internal('api-keys', { name: 'expired', scopes: ['parallel'], quotaPerMinute: 10, expiresAt: new Date(Date.now() - 1000).toISOString() });
    const expiredKey = (await response.json()).key;
    assert.equal((await premium(expiredKey)).status, 403, 'Expired key rejected');
    response = await internal('api-keys/' + goldMeta.id + '/revoke', {});
    data = await response.json();
    assert.equal(data.success, true); assert(data.apiKey.revokedAt, 'Revocation timestamp recorded');
    assert.equal((await premium(goldKey)).status, 403, 'Revoked key rejected immediately');
    assert.equal((await internal('api-keys/legacy/revoke', {})).status, 400, 'Legacy key cannot be revoked here');
    assert.equal((await internal('api-keys/does-not-exist/revoke', {})).status, 404);

    // Generated keys keep working when the env key disappears (safe migration).
    delete process.env.PREMIUM_API_KEY;
    assert.equal((await premium(parallelKey)).status, 200, 'Generated key works without env key');
    process.env.PREMIUM_API_KEY = 'fixture-premium-key-0123456789abcdef';

    // Manual ban + unban, and scan ban records.
    assert.equal((await internal('api-bans', { ip: 'not-an-ip', reason: 'x', durationHours: 1 })).status, 400);
    response = await internal('api-bans', { ip: '203.0.113.9', reason: 'إساءة', durationHours: 2 });
    data = await response.json();
    assert.equal(data.success, true); assert.equal(data.ban.source, 'manual'); assert.equal(data.ban.reason, 'إساءة');
    assert(Math.abs(Date.parse(data.ban.expiresAt) - Date.now() - 2 * 3600000) < 60000);
    response = await fetch(base + '/api/public/rates', { headers: { ...headers, 'X-Forwarded-For': '203.0.113.9' } });
    assert.equal(response.status, 403, 'Manual ban is enforced');
    response = await internal('api-bans/unban', { ip: '203.0.113.9' });
    assert.equal((await response.json()).removed, true);
    response = await fetch(base + '/api/config', { headers: { ...headers, 'X-Forwarded-For': '203.0.113.9' } });
    assert.equal(response.status, 200, 'Unban restores access');
    response = await fetch(base + '/.env', { headers: { ...headers, 'X-Forwarded-For': '203.0.113.10' } });
    assert.equal(response.status, 403);
    response = await internal('api-bans'); data = await response.json();
    const scanBan = data.bans.find(ban => ban.ip === '203.0.113.10');
    assert(scanBan && scanBan.source === 'scan' && /Suspicious route/.test(scanBan.reason), 'Scan ban carries reason/source');
    assert(Math.abs(Date.parse(scanBan.expiresAt) - Date.now() - 30 * 24 * 3600000) < 60000, 'Scan ban stays 30 days');
    await internal('api-bans/unban', { ip: '203.0.113.10' });

    // Alerts: config, auth wave, quota, expiring key, ack.
    response = await internal('api-alerts'); data = await response.json();
    assert.equal(data.success, true);
    assert.deepEqual(Object.keys(data.config).sort(), ['authFailureThreshold', 'enabled', 'expiryWarningDays', 'quotaThreshold']);
    assert.equal((await internal('api-alerts/config', { authFailureThreshold: 0 })).status, 400);
    assert.equal((await internal('api-alerts/config', { unknown: 1 })).status, 400);
    response = await internal('api-alerts/config', { enabled: true, authFailureThreshold: 3, quotaThreshold: 2, expiryWarningDays: 7 });
    assert.equal((await response.json()).config.authFailureThreshold, 3);
    for (let i = 0; i < 3; i++) assert.equal((await premium('wrong-key-' + i + '-0123456789abcdef0123')).status, 403);
    assert.equal((await premium(quotaMeta.key)).status, 429);
    assert.equal((await premium(quotaMeta.key)).status, 429);
    response = await internal('api-keys', { name: 'soon expiring', scopes: ['parallel'], quotaPerMinute: 10, expiresAt: new Date(Date.now() + 2 * 24 * 3600000).toISOString() });
    assert.equal(response.status, 200);
    response = await internal('api-alerts'); data = await response.json();
    const types = data.alerts.map(alert => alert.type);
    assert(types.includes('auth_failure_wave'), 'Auth wave alert raised');
    assert(types.includes('quota_exceeded'), 'Quota alert raised');
    assert(types.includes('key_expiring'), 'Expiring key alert raised');
    const unacked = data.alerts.find(alert => !alert.acknowledged);
    response = await internal('api-alerts/ack', { id: unacked.id });
    assert.equal((await response.json()).alert.acknowledged, true);
    assert.equal((await internal('api-alerts/ack', { id: 'nope' })).status, 404);

    // Stats stay backward compatible and gain the new counters.
    response = await internal('api-stats'); data = await response.json();
    assert(data.public && data.premium && data.config, 'Legacy stats shape kept');
    assert(data.keysCount >= 5 && data.activeKeys >= 3 && data.bannedCount === data.bannedIPsCount);
    assert(data.alertsUnacked >= 1 && data.premiumConfigured === true && data.legacyConfigured === true);
    response = await internal('api-keys'); data = await response.json();
    const used = data.keys.find(key => key.id === goldMeta.id);
    assert(used.requestCount >= 2 && used.lastUsedAt, 'Usage counters visible in key list');
    assert(!JSON.stringify(data).includes(goldKey) && !JSON.stringify(data).includes('hash'), 'List exposes no secret material');

    process.env.PREMIUM_API_KEY = 'short';
    response = await fetch(base + '/api/premium/rates', { headers: { ...headers, Authorization: 'Bearer short' } });
    assert.equal(response.status, 403, 'Short env key is ignored; generated keys keep the route configured');
    assert.equal((await premium(parallelKey)).status, 200, 'Generated key unaffected by short env key');
    console.log('PASS: public snapshot/quotas/CORS, premium legacy+generated keys, scopes, per-key quota, expiry/revoke, manual+scan bans, alerts/ack, stats counters and secret-free storage.');
  } finally {
    if (originalPremium === undefined) delete process.env.PREMIUM_API_KEY; else process.env.PREMIUM_API_KEY = originalPremium;
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = originalCronSecret;
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); delete globalThis.__apiFixture;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
