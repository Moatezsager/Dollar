const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const http = require('node:http');
const path = require('node:path');
const Module = require('node:module');
const express = require('express');
const { build, transformSync } = require('esbuild');

/**
 * Public tracking write endpoints + local retention + shared device
 * identity, isolated with mocked storage. Regression coverage for:
 * unbounded install/telegram writes, telegram counter inflation by
 * refresh loops, message field validation, the visitor_logs fallback
 * that grew without retention, local tables never cleaned, and the
 * socket/analytics device-id split.
 */
async function main() {
  const state = globalThis.__tracking = {
    sql: [], runs: [], inserts: [], rpc: 0, forwarded: [], execs: [],
    changes: 1, messageSyncError: false, config: { enableUserTracking: true },
  };
  const mocks = {
    db: `export const db = {
        prepare(sql) { globalThis.__tracking.sql.push(sql);
          return { run(...args) { globalThis.__tracking.runs.push({ sql, args });
            return { changes: globalThis.__tracking.changes, lastInsertRowid: 7 }; },
            all: () => [], get: () => undefined }; },
        exec(sql) { globalThis.__tracking.execs.push(sql); } };
      export const supabaseAnonKey = 'fixture';
      export const supabase = {
        rpc() { globalThis.__tracking.rpc++; return Promise.resolve({ error: null }); },
        from(table) { return { insert(rows) { globalThis.__tracking.inserts.push({ table, rows });
          return Promise.resolve({ error: table === 'visitor_messages' && globalThis.__tracking.messageSyncError
            ? { message: 'fixture' } : null }); } }; } };`,
    config: 'export const appConfig = globalThis.__tracking.config;',
    security: 'export const messageRateLimiter = (req, res, next) => next();',
    'social.service': `export const lastBroadcastState = {};
      export async function forwardVisitorMessageToTelegram(message) {
        globalThis.__tracking.forwarded.push(message); return true; }`,
    'analytics-tracking': 'export async function recordPageview(req, res) { res.sendStatus(204); } export async function recordEvents(req, res) { res.sendStatus(204); }',
    'broadcastLog.service': 'export async function cleanupOldBroadcastLogs() {}',
    'db.service': 'export function clearDbCache() {} export async function cleanupOldData() {}',
  };
  const built = await build({
    stdin: { contents: "import router from './server/routes/tracking.routes'; export { router }; export * from './server/services/maintenance.service';",
      resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolate', setup(p) {
      p.onResolve({ filter: /^\./ }, args => mocks[path.basename(args.path)]
        ? { path: path.basename(args.path), namespace: 'mock' } : undefined);
      p.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'ts' }));
    } }],
  });
  const mod = new Module(path.join(process.cwd(), 'tests/tracking-isolated.cjs'), module);
  mod.paths = module.paths; mod._compile(built.outputFiles[0].text, mod.id);
  const { router, cleanupLocalDatabase, LOCAL_RETENTION } = mod.exports;

  const app = express();
  app.set('trust proxy', 2); // Render ingress + Cloudflare edge
  app.use(express.json());
  app.use('/api', router);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (route, body, headers = {}) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const installRuns = () => state.runs.filter(r => r.sql.includes('INSERT INTO installs'));
  const counterRuns = () => state.runs.filter(r => r.sql.includes('telegram_counter'));
  try {
    // Install: validated platform, opt-out respected, tight per-IP limit.
    let res = await post('/api/track/install', { platform: 'appinstalled_event' }, { 'x-forwarded-for': '8.8.8.1' });
    assert.equal(res.status, 200); assert.equal(installRuns().at(-1).args[0], 'appinstalled_event');
    res = await post('/api/track/install', { platform: 'x'.repeat(5000) }, { 'x-forwarded-for': '8.8.8.2' });
    assert.equal(installRuns().at(-1).args[0], 'unknown', 'oversized platform is not stored');
    const beforeDnt = installRuns().length;
    await post('/api/track/install', { platform: 'appinstalled_event' }, { 'x-forwarded-for': '8.8.8.3', dnt: '1' });
    assert.equal(installRuns().length, beforeDnt, 'DNT install is not recorded');
    const beforeBot = installRuns().length;
    await post('/api/track/install', { platform: 'appinstalled_event' }, { 'x-forwarded-for': '8.8.8.9', 'user-agent': 'Googlebot' });
    assert.equal(installRuns().length, beforeBot, 'bot install posts are not recorded');
    let limited = 0;
    for (let i = 0; i < 25; i++) {
      res = await post('/api/track/install', { platform: 'appinstalled_event' }, { 'x-forwarded-for': '8.8.8.4' });
      if (res.status === 429) limited++;
    }
    assert(limited >= 5, 'install writes are rate limited per IP');

    // Telegram visits: deduped by the real visitor address from the edge
    // header. Forged XFF entries and rotating edge addresses must not
    // recount the same visitor, and a different visitor must count.
    await post('/api/telegram-click', {}, { 'x-forwarded-for': '1.1.1.1, 9.9.9.9, 104.23.160.1', 'cf-connecting-ip': '9.9.9.9' });
    await post('/api/telegram-click', {}, { 'x-forwarded-for': '2.2.2.2, 9.9.9.9, 104.23.160.2', 'cf-connecting-ip': '9.9.9.9' });
    assert.equal(counterRuns().length, 1, 'same visitor via another edge/forged XFF counts once');
    await post('/api/telegram-click', {}, { 'x-forwarded-for': '9.9.9.8, 104.23.160.1', 'cf-connecting-ip': '9.9.9.8' });
    assert.equal(counterRuns().length, 2, 'different visitor behind the same edge counts');
    await post('/api/telegram-click', {}, { 'cf-connecting-ip': '8.8.8.6', 'user-agent': 'TelegramBot' });
    await post('/api/telegram-click', {}, { 'cf-connecting-ip': '8.8.8.7', 'sec-gpc': '1' });
    assert.equal(counterRuns().length, 2, 'bots and GPC are not counted');
    // Stored fingerprint is HMAC-keyed, not a reversible plain hash.
    const crypto = require('node:crypto');
    const storedHash = state.runs.filter(r => r.sql.includes('INSERT INTO telegram_visits')).at(-1).args[0];
    assert.notEqual(storedHash, crypto.createHash('sha256').update('9.9.9.8_salt_tg').digest('hex').slice(0, 16));

    // Messages: types/lengths validated, no visitor_logs fallback growth.
    res = await post('/api/messages', { email: 'a@b.ly', phone: '091', message: { nested: true } });
    assert.equal(res.status, 400, 'non-string message is a 400, not a 500');
    res = await post('/api/messages', { email: 'a'.repeat(300), phone: '091', message: 'سلام' });
    assert.equal(res.status, 400, 'oversized email rejected');
    state.messageSyncError = true;
    res = await post('/api/messages', { name: ' زائر ', email: ' a@b.ly ', phone: '091', message: 'مرحبا' },
      { 'x-forwarded-for': '8.8.8.8' });
    assert.equal(res.status, 200);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.forwarded.at(-1).email, 'a@b.ly', 'fields trimmed before forwarding');
    assert(!state.inserts.some(i => i.table === 'visitor_logs'), 'no unbounded visitor_logs fallback');
    assert(state.inserts.some(i => i.table === 'visitor_messages'));
    assert.equal(state.forwarded.at(-1).ip, '8.8.8.8', 'message carries the visitor address, not an edge/forged one');
    // The contact form always sends name, empty when left blank (optional).
    res = await post('/api/messages', { name: '', email: 'a@b.ly', phone: '0910000000', message: 'مرحبا' });
    assert.equal(res.status, 200, 'blank optional name is accepted');
    assert.equal(state.forwarded.at(-1).name, 'زائر');
    res = await post('/api/messages', { name: '', email: 'not-an-email', phone: '091', message: 'مرحبا' });
    assert.equal(res.status, 400, 'malformed email rejected server-side');

    // Local retention covers every growing table; VACUUM only after deletes.
    assert.deepEqual(LOCAL_RETENTION.map(r => [r.table, r.days]),
      [['analytics_events', 60], ['messages', 180], ['installs', 365], ['telegram_visits', 90]]);
    state.sql.length = 0; state.execs.length = 0; state.changes = 2;
    cleanupLocalDatabase();
    for (const { table, days } of LOCAL_RETENTION) {
      assert(state.sql.some(sql => sql.includes(`DELETE FROM ${table}`) && sql.includes(`-${days} days`)), table);
    }
    assert(state.execs.includes('VACUUM'));
    state.execs.length = 0; state.changes = 0;
    cleanupLocalDatabase();
    assert(!state.execs.includes('VACUUM'), 'no VACUUM when nothing was deleted');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  // Shared device identity: cookie mirror survives storage eviction, a
  // short-but-valid id is kept (not replaced), new ids mirror to cookie.
  const storageCode = transformSync(fs.readFileSync('src/utils/storage.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' }).code;
  function identityFixture({ stored = {}, cookie = '' } = {}) {
    const data = new Map(Object.entries(stored));
    const fakeStorage = {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, String(value)),
      removeItem: key => data.delete(key), clear: () => data.clear(),
      key: () => null, length: 0,
    };
    const document = { cookie };
    const mod2 = { exports: {} };
    vm.runInNewContext(storageCode, {
      module: mod2, exports: mod2.exports, console,
      window: { localStorage: fakeStorage, sessionStorage: fakeStorage },
      document, location: { protocol: 'https:' },
      crypto: { randomUUID: () => 'generated-uuid-1234' },
    });
    return { ...mod2.exports, data, document };
  }
  const fromCookie = identityFixture({ cookie: '__deviceId=cookie-device-1; other=1' });
  assert.equal(fromCookie.getOrCreateDeviceId(), 'cookie-device-1', 'cookie mirror restores identity');
  assert.equal(fromCookie.data.get('__deviceId'), 'cookie-device-1');
  const shortId = identityFixture({ stored: { __deviceId: 'dev-1234' } });
  assert.equal(shortId.getOrCreateDeviceId(), 'dev-1234', 'valid short id is not replaced');
  const fresh = identityFixture({ stored: { __deviceId: 'bad id!' } });
  assert.equal(fresh.getOrCreateDeviceId(), 'generated-uuid-1234');
  assert(fresh.document.cookie.includes('__deviceId=generated-uuid-1234'));
  assert(fresh.document.cookie.includes('SameSite=Lax') && fresh.document.cookie.includes('Secure'));
  assert.equal(fresh.data.get('analytics_visitor'), 'generated-uuid-1234', 'both keys share one id');

  console.log('PASS tracking routes: install/telegram limits and opt-outs, message validation, local retention, shared device identity');
  delete globalThis.__tracking;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
