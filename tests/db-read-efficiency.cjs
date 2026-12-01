const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

async function check(root) {
  let reads = 0, fail = false, missing = false, release;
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
      }, order() { return query; }, limit() { return query; },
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
  vm.runInNewContext(code, { module: mod, exports: mod.exports, Date, Map, AbortSignal,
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
  await service.initializeRatesFromDB(true);
  assert.equal(reads, 4, 'Explicit force still refreshes after the previous read completes');
  service.clearDbCache(); fail = true;
  await Promise.all([service.initializeRatesFromDB(), service.initializeRatesFromDB(true)]);
  assert.equal(reads, 5);
  fail = false; await service.initializeRatesFromDB();
  assert.equal(reads, 7, 'Failed shared reads are released for retry');
  service.clearDbCache(); missing = true;
  await Promise.all([service.initializeRatesFromDB(true), service.initializeRatesFromDB(true)]);
  assert.equal(reads, 10, 'Legacy fallback is shared too');
  assert.equal(state.rates.parallel.EUR, 10.5);
  assert(selections.every(fields => fields !== '*'), 'Only required snapshot columns are transferred');
  console.log(`PASS ${path.basename(root)}: coalescing, cache, forced refresh, failure retry, legacy fallback and column projection`);
}

(async () => {
  await check(process.cwd());
  if (process.env.WORKER_PROJECT_PATH) await check(path.resolve(process.env.WORKER_PROJECT_PATH));
})().catch(error => { console.error(error); process.exitCode = 1; });
