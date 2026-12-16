const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const express = require('express');
const { transformSync } = require('esbuild');

function load(file, dependencies, extra = {}) {
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, structuredClone, AbortSignal, Date,
    console: { log() {}, warn() {}, error() {} },
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw Error('Unexpected import: ' + name);
    },
    ...extra
  }, { filename: file });
  return mod.exports;
}

async function main() {
  const original = Date.now() - 10000;
  const iso = ms => new Date(ms).toISOString();
  const rates = { parallel: { USD: 11.7, USD_CHECKS: 12, USD_NCB: 12, USD_JBANK: 12 }, official: {},
    previousParallel: {}, previousOfficial: {}, lastChanged: { parallel: { USD: iso(original) }, official: {} }, lastUpdated: iso(original) };
  const state = { rates };
  const appConfig = { terms: [] };
  const reporting = { updateStats(id, price) { events.push(['stat', id, price]); } };
  const events = [], external = [], syncSignals = [];
  let fail = true, parallelRow, readFail = false, parallelReads = 0;
  const supabase = { from(table) {
    let inserted, selectFields = '';
    const query = {
      insert(rows) { inserted = structuredClone(rows); return query; },
      select(fields) { selectFields = fields || ''; return query; }, order() { return query; }, limit() { return query; },
      abortSignal(signal) { if (selectFields.includes('recorded_at')) syncSignals.push(signal); return query; },
      then(resolve, reject) {
        return Promise.resolve().then(() => {
          if (!inserted) {
            if (table !== 'parallel_rates') return { data: [], error: null };
            parallelReads++;
            if (readFail) return { data: null, error: new Error('fixture read failed') };
            return { data: parallelRow ? [parallelRow] : [], error: null };
          }
          if (table === 'parallel_rates') {
            events.push([fail ? 'save-failed' : 'saved', inserted[0]]);
            if (fail) return { error: new Error('fixture write failed') };
          }
          if (table === 'price_changes_log') events.push(['logs', inserted]);
          return { error: null };
        }).then(resolve, reject);
      }
    };
    return query;
  } };
  const service = load('server/services/db.service.ts', {
    '../db': { db: {}, supabase, supabaseAnonKey: 'fixture-only' }, '../state': state, '../config': { appConfig },
    '../utils/helpers': { METAL_IDS: [], isSignificantChange: (a, b) => a !== b },
    './reporting.service': reporting, './rate-history-archive.service': {},
    './alert.service': { checkAndAlertIfCritical: async () => {} }
  });
  const router = load('server/routes/admin/rates.routes.ts', {
    express, '../../state': state, '../../config': { appConfig }, '../../services/db.service': service,
    '../../services/reporting.service': reporting, '../../utils/helpers': { ALLOWED_GOLD_IDS: [] },
    '../../socket/socket.service': { getIO: () => null },
    '../../services/scraper.service': { extractRatesFromText: () => [{ code: 'USD', value: 11.8 }] },
    '../../services/worker-url': { getWorkerServerUrl: () => 'https://worker.invalid' }
  }, {
    process: { env: { WORKER_SERVER_URL: 'https://worker.invalid', WORKER_INTERNAL_SECRET: 'fixture-only' } },
    fetch: async (url, init) => {
      assert.match(url, /^https:\/\/worker\.invalid\/api\/internal\/(manual-broadcast|queue-saved-rates)$/);
      external.push(JSON.parse(init.body).updates);
      return { ok: true, json: async () => ({ success: true }) };
    }
  }).createAdminRatesRouter({ broadcastRatesUpdate: prices => events.push(['socket', prices.parallel.USD, prices.parallel.EUR]) });

  async function submit(path, body) {
    let status = 200;
    await router.stack.find(layer => layer.route?.path === path).route.stack[0].handle({ body }, {
      status(value) { status = value; return this; }, json() {}
    });
    return status;
  }
  for (const [path, body] of [['/manual-extract', { text: 'fixture' }], ['/rates', { updates: { USD_CHECKS: 12.2 } }]]) {
    assert.equal(await submit(path, { ...body, publishToSocial: true }), 503);
    assert.equal(rates.parallel.USD, 11.7);
    assert.equal(rates.parallel.USD_CHECKS, 12);
    assert.equal(rates.parallel.USD_JBANK, 12);
    assert.deepEqual(events.map(event => event[0]), ['save-failed']);
    assert.equal(external.length, 0);
    events.length = 0;
  }

  fail = false;
  assert.equal(await submit('/manual-extract', { text: 'fixture', publishToSocial: true }), 200);
  assert.equal(events[0][0], 'saved');
  assert.equal(events[0][1].usd, 11.8);
  assert.equal(events.find(event => event[0] === 'logs')[1][0].new_price, 11.8);
  assert.equal(external[0][0].newVal, 11.8);
  const manualTime = Date.parse(rates.lastChanged.parallel.USD);

  parallelRow = { usd: 11.7, rates: {}, recorded_at: iso(manualTime + 1000), last_changed: { USD: iso(original) } };
  await service.loadLatestRatesFromSupabase();
  assert.equal(syncSignals.length, 2);
  assert(syncSignals[0] instanceof AbortSignal);
  assert.equal(syncSignals[0], syncSignals[1], 'Both synchronization reads share one deadline');
  assert.equal(rates.parallel.USD, 11.8, 'New row time alone does not override the saved manual price');
  parallelRow = { ...parallelRow, recorded_at: iso(manualTime + 2000), last_changed: { USD: iso(manualTime + 1500) } };
  await service.loadLatestRatesFromSupabase();
  assert.equal(rates.parallel.USD, 11.7, 'A later observation may legitimately return to the old price');

  parallelRow = null; // Drop the future-dated fixture row before further manual edits.
  assert.equal(await submit('/rates', { updates: { USD_JBANK: 11.7 }, publishToSocial: true }), 200);
  assert.equal(rates.parallel.USD_CHECKS, 12);
  assert.equal(external.length, 1, 'An unmatched bank quote cannot be published as the general checks price');
  assert.equal(await submit('/rates', { updates: { USD: 11.85 }, queueAfterSave: true }), 200);
  assert.equal(external.length, 2);
  assert.equal(external[1][0].newVal, 11.85);
  // Worker stored a newer EUR after Dollar's last sync; a manual USD edit must
  // carry that EUR (value and time) into the inserted row, memory and broadcast.
  rates.parallel.EUR = 12.9;
  rates.lastChanged.parallel.EUR = iso(original);
  const eurWorkerTime = iso(Date.now());
  parallelRow = { usd: 11.85, rates: { USD: 11.85, EUR: 13.1 }, recorded_at: eurWorkerTime,
    last_changed: { USD: rates.lastChanged.parallel.USD, EUR: eurWorkerTime } };
  events.length = 0;
  const readsBefore = parallelReads;
  assert.equal(await submit('/rates', { updates: { USD: 11.9 } }), 200);
  assert.equal(parallelReads - readsBefore, 1, 'Exactly one latest-row read per manual save');
  const insertedRow = events.find(event => event[0] === 'saved')[1];
  assert.equal(insertedRow.rates.USD, 11.9, 'Manual USD value is inserted');
  assert.equal(insertedRow.usd, 11.9);
  assert.equal(insertedRow.rates.EUR, 13.1, 'Newer Worker EUR is not reverted by the manual map');
  assert.equal(insertedRow.last_changed.EUR, eurWorkerTime);
  assert.equal(rates.parallel.EUR, 13.1, 'Memory holds the merged EUR');
  assert.equal(rates.lastChanged.parallel.EUR, eurWorkerTime);
  assert.deepEqual(events.find(event => event[0] === 'socket').slice(1), [11.9, 13.1],
    'Broadcast carries the merged values, not the stale EUR');

  // If that read fails, nothing is inserted and the result says why.
  readFail = true;
  events.length = 0;
  const failedSave = await service.saveToSupabase('parallel', { manual: true });
  assert.equal(failedSave.ok, false);
  assert.match(failedSave.errors[0], /parallel_rates: تعذر قراءة أحدث الأسعار قبل الحفظ اليدوي/);
  assert.match(failedSave.errors[0], /fixture read failed/);
  assert.equal(events.filter(event => event[0] === 'saved' || event[0] === 'save-failed').length, 0,
    'No parallel_rates insert is attempted when the pre-save read fails');
  assert.equal(await submit('/rates', { updates: { USD: 12 } }), 503);
  assert.equal(rates.parallel.USD, 11.9, 'Manual edit is rolled back when the save is refused');
  assert.equal(rates.parallel.EUR, 13.1);
  assert.equal(events.filter(event => event[0] === 'saved' || event[0] === 'save-failed').length, 0);
  readFail = false;

  // Re-entering the same price: no lastChanged renewal, no publish, and
  // unknown codes are rejected instead of entering the price map.
  const usdChangedAt = rates.lastChanged.parallel.USD;
  const externalBefore = external.length;
  assert.equal(await submit('/rates', { updates: { USD: 11.9 }, publishToSocial: true }), 200);
  assert.equal(rates.lastChanged.parallel.USD, usdChangedAt, 'unchanged price does not renew lastChanged');
  assert.equal(external.length, externalBefore, 'unchanged price is not published as new');
  assert.equal(await submit('/rates', { updates: { NOPE_COIN: 5 } }), 400, 'unknown code rejected');
  assert.equal(rates.parallel.NOPE_COIN, undefined);

  console.log('PASS manual persistence, price logs, Socket.IO publication, saved prices on Worker requests, timestamp-based override protection and newer-Worker merge on manual save');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
