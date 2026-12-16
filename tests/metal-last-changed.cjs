const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const mod = { exports: {} };
vm.runInNewContext(
  transformSync(fs.readFileSync('src/utils/lastChangedLabel.ts', 'utf8'), { loader: 'ts', format: 'cjs', target: 'node20' }).code,
  { module: mod, exports: mod.exports, Date, Intl },
);
const { formatMetalLastChanged } = mod.exports;

// Tripoli is UTC+2: 15:00Z is 17:00 in Tripoli.
const now = new Date('2026-12-16T13:00:00Z'); // 15:00 Tripoli, 16 Dec
assert.equal(formatMetalLastChanged('2026-12-16T07:30:00Z', now), 'آخر تغيّر: اليوم 09:30');
assert.equal(formatMetalLastChanged('2026-12-15T15:00:00Z', now), 'آخر تغيّر: أمس 17:00');
assert.equal(formatMetalLastChanged('2026-12-13T15:00:00Z', now), 'آخر تغيّر: 13/12/2026 17:00');
// Tripoli calendar day, not elapsed hours: 23:30 Tripoli yesterday is "أمس"
// even though it is under a day ago, and 00:30 Tripoli today is "اليوم".
assert.equal(formatMetalLastChanged('2026-12-15T21:30:00Z', now), 'آخر تغيّر: أمس 23:30');
assert.equal(formatMetalLastChanged('2026-12-15T22:30:00Z', now), 'آخر تغيّر: اليوم 00:30');
assert.equal(formatMetalLastChanged('invalid', now), null);

// Metals use the calendar label in the card; other rates keep relative time.
const cell = fs.readFileSync('src/components/RateCell.tsx', 'utf8');
assert.match(cell, /isGoldOrSilver \? formatMetalLastChanged\(lastChangedDate\)/);
assert.match(cell, /cleanArabicDistance\(formatDistanceToNow/);
console.log('PASS: metal last-change label اليوم/أمس/date in Tripoli time, invalid rejected, card wiring present');
