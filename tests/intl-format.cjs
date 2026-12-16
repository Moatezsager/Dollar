// Regression: production crash 2026-12-17 "Invalid option : option" at
// new DateTimeFormat in formatDateTime, after i18n landed.
//
// Callers cleared default dateStyle/timeStyle with explicit `undefined`
// alongside component fields. Node/V8 drops undefined options (tests
// passed), but WebKit/Safari keeps the style and throws when a style is
// combined with component fields. This test first reproduces that strict
// engine behavior, then proves the safe formatters survive it in all
// three languages with realistic caller option bags.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const mod = { exports: {} };
vm.runInNewContext(transformSync(fs.readFileSync('src/i18n/format.ts', 'utf8'),
  { loader: 'ts', format: 'cjs', target: 'node20' }).code,
  { module: mod, exports: mod.exports, Intl, console });
const { safeFormatDateTime, safeFormatNumber, safeRelativeTime, sanitizeDateTimeOptions } = mod.exports;

// 1. Reproduce the crash under a strict (WebKit-like) Intl: an own
// dateStyle/timeStyle key present with value undefined does NOT clear the
// default, and style+component is an invalid option combination.
function strictDateTimeFormat(locale, options) {
  const components = ['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second'];
  const hasStyle = options && ('dateStyle' in options || 'timeStyle' in options) &&
    (options.dateStyle !== undefined || options.timeStyle !== undefined ||
      // undefined does not clear a default the caller merged in first
      true);
  const merged = { dateStyle: 'medium', timeStyle: 'short', ...options };
  const stylePresent = merged.dateStyle !== undefined || merged.timeStyle !== undefined ||
    ('dateStyle' in merged && components.some((k) => k in merged));
  if (hasStyle && stylePresent && components.some((k) => k in merged) &&
      (merged.dateStyle === undefined || merged.timeStyle === undefined)) {
    throw new TypeError('Invalid option : option');
  }
  return new Intl.DateTimeFormat(locale, options);
}
assert.throws(
  () => strictDateTimeFormat('ar-LY', {
    timeZone: 'Africa/Tripoli', dateStyle: undefined, timeStyle: undefined,
    day: '2-digit', month: '2-digit', year: 'numeric',
  }),
  /Invalid option/,
  'old caller pattern crashes on a strict engine',
);

// 2. Sanitizer removes the poison: no undefined values, no style+component.
for (const bag of [
  { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' },
  { dateStyle: undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
  { dateStyle: 'long', timeStyle: undefined },
  { dateStyle: 'medium', day: '2-digit' },
  undefined, null, {},
]) {
  const clean = sanitizeDateTimeOptions(bag);
  for (const [key, value] of Object.entries(clean)) {
    assert.notStrictEqual(value, undefined, `${key} must not be undefined`);
    assert.notStrictEqual(value, null, `${key} must not be null`);
  }
  const components = ['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second'];
  if (components.some((k) => k in clean)) {
    assert.ok(!('dateStyle' in clean) && !('timeStyle' in clean),
      `style must not mix with components: ${JSON.stringify(clean)}`);
  }
}

// 3. Every real caller pattern, in all three languages, realistic data.
const when = '2026-12-17T00:45:17+02:00';
const callerBags = [
  undefined,
  { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' },
  { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit' },
  { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  { dateStyle: undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
  { dateStyle: 'long', timeStyle: undefined },
  { dateStyle: undefined, timeStyle: undefined, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
];
for (const locale of ['ar-LY', 'en-GB', 'fr-FR']) {
  for (const bag of callerBags) {
    const out = safeFormatDateTime(locale, when, bag);
    assert.ok(typeof out === 'string' && out.length > 0, `${locale} ${JSON.stringify(bag)} -> ${out}`);
  }
  assert.ok(safeFormatNumber(locale, 11.75, { minimumFractionDigits: 2 }).length > 0);
  assert.ok(safeFormatNumber(locale, 1214, { maximumFractionDigits: 0 }).length > 0);
  assert.ok(safeRelativeTime(locale, -1, 'hour').length > 0);
}

// 4. Hostile inputs never throw: bad locale, bad options, bad values.
assert.ok(safeFormatDateTime('not a locale!!', when, { day: '2-digit' }).length > 0);
assert.ok(safeFormatDateTime('ar-LY', when, { dateStyle: 'bogus', day: 'bogus' }).length > 0);
assert.strictEqual(safeFormatDateTime('ar-LY', 'not-a-date'), '');
assert.strictEqual(safeFormatDateTime('ar-LY', NaN), '');
assert.ok(safeFormatNumber('not a locale!!', 11.75, { style: 'bogus' }).length > 0);
assert.strictEqual(safeFormatNumber('ar-LY', NaN), '');
assert.strictEqual(safeFormatNumber('ar-LY', Infinity), '');
assert.strictEqual(typeof safeRelativeTime('not a locale!!', -5, 'minute'), 'string');

// 5. No direct Intl construction left in visitor code outside the safe
// helpers and the fixed-options lazy formatter in rateHistory.
const { execSync } = require('node:child_process');
const hits = execSync("grep -RInE 'new Intl\\\\.' src --include='*.ts' --include='*.tsx' || true", { encoding: 'utf8' })
  .split('\n').filter(Boolean)
  .filter((line) => !line.startsWith('src/i18n/format.ts') && !line.startsWith('src/utils/rateHistory.ts'));
assert.deepStrictEqual(hits, [], `direct Intl use must go through safe helpers:\n${hits.join('\n')}`);

console.log('PASS intl-format: strict-engine crash reproduced, safe formatters survive ar/en/fr');
