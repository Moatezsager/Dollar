const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function load(file, dependencies) {
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, structuredClone, AbortSignal, Date, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error() {} },
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name === 'crypto') return require('crypto');
      throw Error('Unexpected import: ' + name);
    },
  }, { filename: file });
  return mod.exports;
}

const config = load('server/config.ts', {
  './db': { db: null, supabase: null, supabaseAnonKey: '' },
  '../telegramClient': {},
  './services/secret-store': {
    encodeConfigSecrets: c => structuredClone(c),
    decodeConfigSecrets: c => structuredClone(c),
  },
});
const helpers = load('server/utils/helpers.ts', {});
const scraper = load('server/services/scraper.service.ts', {
  '../state': { rates: { parallel: {}, official: {} }, history: [] },
  '../config': config,
  '../db': { db: null, supabase: null },
  './db.service': { logErrorArabic: async () => {}, logPriceChange: async () => {}, saveToSupabase: async () => {}, syncCheckRates: async () => {} },
  './ai.service': { extractRatesWithAI: async () => [] },
  './social.service': { broadcastOfficialRates: async () => {}, broadcastRateChanges: async () => {}, getOrInitTelegramManager: () => null, lastBroadcastState: {}, lastOfficialBroadcastDate: '' },
  '../../telegramClient': { fetchPublicChannelMessages: async () => [] },
  '../utils/helpers': helpers,
  './reporting.service': { updateStats: () => {} },
});

const extract = text => scraper.extractRatesDetailedFromText(text, { preferBuy: true, includeSmartAliases: true });
const byCode = r => Object.fromEntries(r.items.map(i => [i.code, i.value]));

// نص معتز حرفياً: عشرة أصناف
const moatez = `الدولار 9
شيك 9
حوالة تركيا 9
حوالة دبي 9
حوالة الصين 9
دينار تونسي 3
ليرة تركيا 0.15
يورو 12
جنيه مصري 17
باوند 10`;
assert.deepEqual(byCode(extract(moatez)), {
  USD: 9, USD_CHECKS: 9, USD_TR: 9, USD_AE: 9, USD_CN: 9,
  TND: 3, TRY: 0.15, EUR: 12, EGP: 0.17, GBP: 10,
});

// الذهب بعياراته والسبيكة
assert.deepEqual(byCode(extract('ذهب عيار 21 850\nعيار 18: 730\nذهب عيار 24 970\nسبيكة 24 975\nسبيكة 18 735')), {
  GOLD_SCRAP_21: 850, GOLD_SCRAP_18: 730, GOLD_CAST_24: 970, GOLD_CAST_18: 735,
});

// تنويعات: أرقام عربية، فواصل، = و: و-
assert.deepEqual(byCode(extract('دولار = ٩٫٥\nصك: 9,25\nحوالة تركيا - 9\nاليورو ١٢\nجنيه إسترليني 10.5\nتونسي 3.1\nليرة 0.15')), {
  USD: 9.5, USD_CHECKS: 9.25, USD_TR: 9, EUR: 12, GBP: 10.5, TND: 3.1, TRY: 0.15,
});

// سطر فاسد لا يكسر الباقي ويظهر في غير المطابق
const mixed = extract('الدولار 9\nسطر فاسد تماماً\nيورو 12');
assert.deepEqual(byCode(mixed), { USD: 9, EUR: 12 });
assert.ok(mixed.unmatchedLines.some(l => l.includes('فاسد')));

// قيمة شاذة تُنبه ولا تُستخرج
const outlier = extract('الدولار 99\nيورو 12');
assert.deepEqual(byCode(outlier), { EUR: 12 });
assert.equal(outlier.warnings.length, 1);
assert.equal(outlier.warnings[0].code, 'USD');

console.log('PASS text-extract');
