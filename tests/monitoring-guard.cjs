const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function load(file, dependencies, extra = {}) {
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, structuredClone, AbortSignal, Date,
    console: { log() {}, warn() {}, error() {} },
    process: { env: {} },
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw Error('Unexpected import: ' + name);
    },
    ...extra
  }, { filename: file });
  return mod.exports;
}

async function main() {
  // --- Manual typo guard (pure) ---
  const guard = load('server/services/manual-rate-guard.ts', {});
  const terms = [
    { id: 'USD', name: 'دولار', min: 5, max: 25 },
    { id: 'TND', name: 'تونسي', min: 2.5, max: 3.8 },
    { id: 'GOLD_SCRAP_18', name: 'ذهب كسر 18', min: 1, max: 10000 },
  ];
  const current = { USD: 11.7, TND: 3.2, GOLD_SCRAP_18: 8500 };
  assert.equal(guard.findSuspiciousManualRates([{ code: 'USD', value: 11.85 }], current, terms).length, 0, 'normal move passes');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'USD', value: 14.5 }], current, terms).length, 0, '~24% real move passes');
  const typo = guard.findSuspiciousManualRates([{ code: 'USD', value: 117 }], current, terms);
  assert.equal(typo.length, 1, 'decimal-point typo flagged');
  assert.equal(typo[0].reason, 'large-change');
  assert.match(guard.suspiciousManualRatesMessage(typo), /لم يُحفظ شيء/);
  assert.match(guard.suspiciousManualRatesMessage(typo), /confirmLargeChange/);
  assert.equal(guard.findSuspiciousManualRates([{ code: 'GOLD_SCRAP_18', value: 850 }], current, terms).length, 1, 'gold missing-zero typo flagged');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'TND', value: 5.5 }], current, terms).length, 0, 'TND keeps its wider 100% allowance');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'USD', value: 11.7 }], current, terms).length, 0, 'unchanged price passes');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'EUR', value: 13.1 }], current, terms).length, 0, 'first entry without bounds passes');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'USD', value: 117 }], {}, terms)[0].reason, 'out-of-bounds', 'first entry outside configured bounds flagged');
  assert.equal(guard.findSuspiciousManualRates([{ code: 'USD', value: 25.4 }], { USD: 24.9 }, terms).length, 0, 'small move past stale config max is not blocked');

  // --- Visitor crash aggregation + cooldown + suppressed count ---
  let now = 1_000_000_000;
  class FakeDate extends Date { static now() { return now; } }
  const sends = [];
  let deliveryOK = true;
  const alert = load('server/services/alert.service.ts', {
    '../config': { appConfig: { telegramBotToken: '123456789:fixture_token_for_testing_only_12345', telegramAdminChatId: '42' } },
  }, {
    Date: FakeDate,
    fetch: async (url, init) => {
      assert.match(String(url), /^https:\/\/api\.telegram\.org\//);
      sends.push(JSON.parse(init.body));
      return { ok: deliveryOK, json: async () => ({ ok: deliveryOK }) };
    },
  });
  const crash = () => alert.checkAndAlertIfCritical('render failed', 'React ErrorBoundary: fixture', { source: 'client', ip: '203.0.113.7' });
  await crash(); await crash();
  assert.equal(sends.length, 0, 'two isolated crashes stay silent');
  await crash();
  assert.equal(sends.length, 1, 'third crash in the window alerts once');
  assert.match(sends[0].text, /انهيار في عرض الصفحة/);
  assert.match(sends[0].text, /3 مرات خلال 5 دقائق/, 'alert aggregates the count');
  for (let i = 0; i < 7; i++) await crash();
  assert.equal(sends.length, 1, 'cooldown suppresses repeat crash alerts');
  now += 31 * 60 * 1000;
  await crash(); await crash();
  assert.equal(sends.length, 1, 'a fresh window still needs the threshold');
  await crash();
  assert.equal(sends.length, 2, 'crashes after cooldown alert again');
  assert.match(sends[1].text, /7 انهياراً جُمعت دون تنبيه/, 'suppressed crashes are reported, not lost');

  // Failed delivery: short retry pause, not a 30-minute silence.
  now += 31 * 60 * 1000;
  deliveryOK = false;
  await crash(); await crash(); await crash();
  assert.equal(sends.length, 3, 'delivery attempted');
  await crash();
  assert.equal(sends.length, 3, 'failed delivery pauses briefly instead of hammering');
  now += 6 * 60 * 1000;
  deliveryOK = true;
  await crash();
  assert.equal(sends.length, 4, 'alert retries after the short pause');

  // Non-render client noise never counts toward the crash alert.
  const before = sends.length;
  for (let i = 0; i < 5; i++) {
    await alert.checkAndAlertIfCritical('Failed to fetch', 'Global Error Handler', { source: 'client' });
  }
  assert.equal(sends.length, before, 'global client noise is not a render crash');

  // --- Per-IP client-error cap ---
  const t0 = 2_000_000_000;
  for (let i = 0; i < 10; i++) assert.equal(alert.clientErrorRateLimited('198.51.100.9', t0 + i), false);
  assert.equal(alert.clientErrorRateLimited('198.51.100.9', t0 + 20), true, 'eleventh report in a minute is capped');
  assert.equal(alert.clientErrorRateLimited('198.51.100.10', t0 + 20), false, 'other visitors unaffected');
  assert.equal(alert.clientErrorRateLimited('198.51.100.9', t0 + 61_000), false, 'cap resets after the window');

  // --- Written configuration guarantees ---
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.match(pkg.scripts.start, /^NODE_ENV=production /, 'npm start forces production mode on Render');
  const renderYaml = fs.readFileSync('render.yaml', 'utf8');
  assert.match(renderYaml, /key: NODE_ENV\s*\n\s*value: production/, 'render.yaml declares NODE_ENV=production');
  for (const key of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) {
    assert.match(renderYaml, new RegExp(`key: ${key}\\s*\\n\\s*sync: false`), `${key} declared without a committed value`);
  }
  const serverTs = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverTs, /checkAndAlertIfCritical\(error\.message, "uncaughtException"/, 'fatal crash alerts before exit');
  assert.match(serverTs, /فشل إقلاع خدمة Dollar/, 'startup failure alerts before exit');
  const logger = fs.readFileSync('src/utils/logger.ts', 'utf8');
  assert.match(logger, /sessionStorage/, 'client dedupes identical error reports per session');
  assert.equal(fs.existsSync('firebase-applet-config.json'), false, 'dead Firebase web config removed');

  console.log('PASS monitoring aggregation/cooldown, client-error cap, manual typo guard, NODE_ENV/VAPID config');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
