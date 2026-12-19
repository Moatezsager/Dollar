const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const express = require('express');
const { transformSync } = require('esbuild');

// Regression tests for the deep Dollar audit: honest converter/share
// numbers, config-term validation, and no fake success on admin routes.
function load(file, dependencies, extra = {}) {
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, structuredClone, AbortSignal, Date, console,
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw Error('Unexpected import: ' + name);
    },
    ...extra,
  }, { filename: file });
  return mod.exports;
}

async function call(router, method, path, { body = {}, params = {}, query = {} } = {}) {
  const layer = router.stack.find(l => l.route?.path === path && l.route.methods[method]);
  assert(layer, `${method} ${path} exists`);
  let status = 200, payload;
  const res = { headersSent: false, destroyed: false,
    status(v) { status = v; return this; },
    setHeader() { return this; }, set() { return this; },
    json(v) { payload = v; return this; } };
  await layer.route.stack.at(-1).handle({ body, params, query, headers: {}, socket: {} }, res);
  return { status, payload };
}

async function main() {
  // Converter: missing official rate stays missing (was fabricated 1:1).
  const { parseAmount, convertAmounts } = load('src/utils/converter.ts', {});
  assert.equal(parseAmount('١٬٠٠٠٫٥'), 1000.5);
  assert.equal(parseAmount('1,000 دولار'), 1000);
  assert.deepEqual(JSON.parse(JSON.stringify(convertAmounts('top', '100', 9.5, 0, false))),
    { topAmount: 100, parallelAmount: 950, officialAmount: null });
  assert.deepEqual(JSON.parse(JSON.stringify(convertAmounts('top', '950 دينار', 9.5, 6.4, true))),
    { topAmount: 100, parallelAmount: 950, officialAmount: 640 });
  assert.equal(convertAmounts('parallel', '950', 0, 6.4, false).topAmount, null);

  // Share card: <2 readings means unknown range, not invented stats.
  const { shareCardStats } = load('src/hooks/useShareImage.ts', { react: { useState: v => [v, () => {}] },
    '../i18n': { useI18n: () => ({ t: (key) => key, itemName: (id, fallback) => fallback }) },
    '../utils/trackEvent': { trackEvent: () => {} } });
  const now = Date.now();
  const one = shareCardStats([{ time: new Date(now).toISOString(), ratesParallel: { EUR: 12 } }], 'EUR', 12, false, now);
  assert.deepEqual([...[one.max, one.min, one.avg, one.trend]], [null, null, null, null]);
  const many = shareCardStats([
    { time: new Date(now - 3600e3).toISOString(), ratesParallel: { EUR: 11 } },
    { time: new Date(now).toISOString(), ratesParallel: { EUR: 12 } },
  ], 'EUR', 12, false, now);
  assert.deepEqual([...[many.max, many.min, many.avg, many.trend]], [12, 11, 11.5, 'up']);

  // Config: malformed terms rejected before replacing live config.
  const appConfig = { channels: ['a'], terms: [{ id: 'USD', name: 'دولار', regex: 'x(\\d)', min: 1, max: 9, isInverse: false, flag: 'us' }], enableUserTracking: true };
  const configRouter = load('server/routes/admin/config.routes.ts', {
    express,
    '../../config': { appConfig, getAdminSafeConfig: () => appConfig,
      updateAppConfig: next => Object.assign(appConfig, next), saveConfigToSupabase: async () => true },
    '../../state': { serverStartTime: new Date() },
    '../../services/social.service': { facebookBroadcastStatus: {}, telegramBroadcastStatus: {} },
    '../../middleware/security': { getPublicApiConfig: () => ({}), banIp: () => ({}), unbanIp: () => false, listBans: () => [] },
    '../../services/developer-api.service': { API_KEY_SCOPES: ['parallel', 'official', 'gold', 'transfers'],
      listApiKeys: () => [], createApiKey: async () => ({ ok: false, error: 'fixture' }),
      revokeApiKey: async () => ({ ok: false, status: 404, error: 'fixture' }),
      listApiAlerts: async () => ({ alerts: [], config: {} }),
      updateAlertConfig: async () => ({ ok: false, error: 'fixture' }),
      acknowledgeAlert: async () => ({ ok: false, error: 'fixture' }),
      developerApiCounts: () => ({ keysCount: 0, activeKeys: 0, alertsUnacked: 0 }),
      premiumConfigured: () => false, legacyPremiumKey: () => null },
    '../../../shared/developerApi': { PUBLIC_API_BOUNDS: { minWindow: 60000, maxWindow: 3600000, minRequests: 1, maxRequests: 5 } },
  }).createAdminConfigRouter({ apiStats: {}, getUserLogs: () => [], clearUserLogs() {},
    broadcastRatesUpdate() {}, broadcastConfigUpdate() {}, broadcastUserLogs() {} });
  const goodTerm = { id: 'EUR', name: 'يورو', regex: 'y(\\d)', min: 1, max: 9, isInverse: false, flag: 'eu' };
  let r = await call(configRouter, 'post', '/config', { body: { channels: ['a'], terms: [{ ...goodTerm, regex: '([' }] } });
  assert.equal(r.status, 400, 'broken regex rejected');
  r = await call(configRouter, 'post', '/config', { body: { channels: ['a'], terms: [{ ...goodTerm, min: 10, max: 9 }] } });
  assert.equal(r.status, 400, 'min>max rejected');
  r = await call(configRouter, 'post', '/config', { body: { channels: ['a'], terms: [goodTerm, goodTerm] } });
  assert.equal(r.status, 400, 'duplicate term id rejected');
  assert.equal(appConfig.terms[0].id, 'USD', 'live config untouched by rejected saves');
  r = await call(configRouter, 'post', '/tracking/toggle', { body: { enabled: true } });
  assert.equal(r.payload.enabled, true, 'explicit tracking state honoured, not flipped');
  r = await call(configRouter, 'post', '/tracking/toggle', { body: { enabled: true } });
  assert.equal(r.payload.enabled, true, 'retry does not flip it back');

  // Admin messages: missing id is 404, not fake success.
  const messagesRouter = load('server/routes/admin/messages.routes.ts', {
    express, '../../db': { db: { prepare: () => ({ run: () => ({ changes: 0 }), all: () => [] }) } },
  }).default;
  assert.equal((await call(messagesRouter, 'delete', '/messages/:id', { params: { id: '9' } })).status, 404);
  assert.equal((await call(messagesRouter, 'put', '/messages/:id/status', { params: { id: '9' }, body: { status: 'read' } })).status, 404);

  // History records: invalid market, fake delete, authoritative USD column.
  const rows = [{ id: 1, recorded_at: new Date(now).toISOString(), rates: { USD: 1 }, usd: 9.5 }];
  const supabase = { from() {
    const q = { select: () => q, order: () => q, limit: () => q, range: () => q, abortSignal: () => q, eq: () => q,
      delete: () => q, update: () => q,
      then: resolve => Promise.resolve({ data: rows, error: null }).then(resolve) };
    return q;
  } };
  const rates = { parallel: { USD: 9.5 }, official: {}, previousParallel: {}, previousOfficial: {},
    lastChanged: { parallel: {}, official: {} }, lastUpdated: new Date(now).toISOString() };
  const dbRouter = load('server/routes/admin/database.routes.ts', {
    express, '../../state': { rates }, '../../config': { appConfig },
    '../../db': { supabase, supabaseAnonKey: 'fixture' },
    '../../services/db.service': { clearDbCache() {}, recentChangesLog: [], syncCheckRates: async () => false,
      fetchHistoryFromSupabase: async () => [] },
    '../../services/social.service': { broadcastRateChanges: async () => {} },
    '../../socket/socket.service': { getIO: () => null },
    '../../utils/helpers': { obfuscateData: v => v },
    '../../services/worker-maintenance.service': { requestWorkerMaintenance: async () => {} },
    '../../services/manual-rate-guard': load('server/services/manual-rate-guard.ts', {}),
  }).createAdminDatabaseRouter({ broadcastRatesUpdate() {}, clearUserLogs() {} });
  assert.equal((await call(dbRouter, 'get', '/records/:market/:currency',
    { params: { market: 'bogus', currency: 'USD' } })).status, 400);
  r = await call(dbRouter, 'get', '/records/:market/:currency', { params: { market: 'parallel', currency: 'USD' } });
  assert.equal(r.payload.records[0].value, 9.5, 'USD record value comes from the usd column');
  rows.length = 0;
  assert.equal((await call(dbRouter, 'delete', '/records/:market/:id',
    { params: { market: 'parallel', id: '404' } })).status, 404, 'deleting a missing record is not success');

  // Error logs: limit clamped, unavailable DB is honest 503.
  let seenLimit = null;
  const logsRouter = load('server/routes/admin/logs.routes.ts', {
    express,
    '../../db': { supabase: { from: () => ({ select: () => ({ order: () => ({ limit: n => { seenLimit = n; return Promise.resolve({ data: [], error: null }); } }) }) }) },
      supabaseAnonKey: 'fixture' },
    '../../services/broadcastLog.service': { getBroadcastLogPage: () => ({}), getBroadcastLogSummary: () => ({}) },
    '../../services/social.service': { getRetryQueueCount: () => 0 },
  }).default;
  await call(logsRouter, 'get', '/error-logs', { query: { limit: '100000' } });
  assert.equal(seenLimit, 200, 'error-log limit clamped');

  console.log('PASS dollar-audit: converter/share honesty, config validation, no fake admin success');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
