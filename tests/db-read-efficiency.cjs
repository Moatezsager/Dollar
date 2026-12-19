const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

async function check(root) {
  let reads = 0, fail = false, missing = false, release;
  let now = Date.now();
  class Clock extends Date { static now() { return now; } }
  let gate = new Promise(resolve => { release = resolve; });
  const selections = [];
  const state = { rates: { parallel: {}, official: {}, previousParallel: {}, previousOfficial: {},
    lastChanged: { parallel: {}, official: {} }, lastUpdated: '' }, history: [] };
  const timestamp = new Date().toISOString();
  const supabase = { from(table) {
    reads++;
    const query = {
      select(fields) {
        if (table === 'official_rates') assert.equal(fields, 'usd,rates,recorded_at', 'Official table does not have last_changed');
        selections.push(fields); return query;
      }, order() { return query; }, limit(value) {
        assert.equal(value, table === 'exchange_rates' ? 50 : 60, 'Current-rate lookback stays bounded');
        return query;
      }, abortSignal(signal) {
        assert(signal instanceof AbortSignal, 'Each snapshot read has a deadline');
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(gate).then(() => {
          if (fail) throw Error('Isolated read failure');
          if (missing && table !== 'exchange_rates') return { data: null, error: { message: `relation "${table}" does not exist` } };
          if (table === 'exchange_rates') return { data: [{ recorded_at: timestamp,
            rates_parallel: { USD: 9.8, EUR: 10.5 }, rates_official: { USD: 6.4 } }], error: null };
          return { data: [{ usd: table === 'parallel_rates' ? 9.8 : 6.4,
            rates: { USD: table === 'parallel_rates' ? 9.8 : 6.4 }, recorded_at: timestamp, last_changed: { USD: timestamp } }], error: null };
        }).then(resolve, reject);
      },
    };
    return query;
  } };
  const mocks = {
    '../db': { supabase, supabaseAnonKey: 'isolated', supabaseKey: 'isolated', db: {} },
    '../state': state, '../config': { appConfig: {} },
    '../utils/helpers': { isSignificantChange: (a, b, threshold = 0.005) => Math.abs(a - b) >= threshold },
    './reporting.service': { updateStats() {} },
    './alert.service': { checkAndAlertIfCritical: async () => {} },
    './rate-history-archive.service': { archiveOldRateHistory: async () => {} },
    '../utils/logger': { addLog() {} },
  };
  const mod = { exports: {} }, file = path.join(root, 'server/services/db.service.ts');
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node20' }).code;
  vm.runInNewContext(code, { module: mod, exports: mod.exports, Date: Clock, Map, AbortSignal,
    console: { log() {}, warn() {}, error() {} },
    require(name) { if (Object.hasOwn(mocks, name)) return mocks[name]; throw Error(`Unexpected dependency: ${name}`); },
  }, { filename: file });
  const service = mod.exports;
  const concurrent = Array.from({ length: 12 }, (_, i) => service.initializeRatesFromDB(i % 2 === 0));
  assert.equal(reads, 1, 'Concurrent requests share the first database read');
  release(); await Promise.all(concurrent); gate = undefined;
  assert.equal(reads, 2, '12 callers perform one pair of market queries, not 24');
  assert.equal(state.rates.parallel.USD, 9.8);
  assert.equal(state.rates.official.USD, 6.4);
  await service.initializeRatesFromDB();
  assert.equal(reads, 2, 'Existing TTL still prevents fresh-cache reads');
  await service.initializeRatesFromDB(true, true);
  assert.equal(reads, 2, 'Public forced refreshes reuse recent data');
  now += 30000;
  await service.initializeRatesFromDB(true, true);
  assert.equal(reads, 4, 'Public refresh waits the full 30s shared interval, matching the cache TTL');
  await service.initializeRatesFromDB(true);
  assert.equal(reads, 6, 'Internal force still refreshes immediately');
  service.clearDbCache(); fail = true;
  await Promise.all([service.initializeRatesFromDB(), service.initializeRatesFromDB(true)]);
  assert.equal(reads, 7);
  fail = false;
  await Promise.all(Array.from({ length: 25 }, (_, index) => service.initializeRatesFromDB(index % 2 === 0, true)));
  assert.equal(reads, 7, 'Public requests do not add database work during the failure cooldown');
  assert.equal(state.rates.parallel.USD, 9.8, 'The last confirmed rate stays available');
  now += 30000;
  await service.initializeRatesFromDB();
  assert.equal(reads, 9, 'Requests can recover automatically when the cooldown expires');
  service.clearDbCache(); missing = true;
  await Promise.all([service.initializeRatesFromDB(true), service.initializeRatesFromDB(true)]);
  assert.equal(reads, 12, 'Legacy fallback is shared too');
  assert.equal(state.rates.parallel.EUR, 10.5);
  assert(selections.every(fields => fields !== '*'), 'Only required snapshot columns are transferred');
  console.log(`PASS ${path.basename(root)}: coalescing, cache, forced refresh, failure retry, legacy fallback and column projection`);
}

(async () => {
  await check(process.cwd());
  if (process.env.WORKER_PROJECT_PATH) await check(path.resolve(process.env.WORKER_PROJECT_PATH));
})().catch(error => { console.error(error); process.exitCode = 1; });
