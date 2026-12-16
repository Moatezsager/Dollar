const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const mod = { exports: {} };
vm.runInNewContext(transformSync(fs.readFileSync('src/utils/detectCurrency.ts', 'utf8'),
  { loader: 'ts', format: 'cjs', target: 'node20' }).code, { module: mod, exports: mod.exports });
const { detectCurrency } = mod.exports;
assert.equal(detectCurrency('100 دولار'), 'USD');
assert.equal(detectCurrency('$100'), 'USD');
assert.equal(detectCurrency('50 يورو'), 'EUR');
assert.equal(detectCurrency('£10'), 'GBP');
assert.equal(detectCurrency('200 جنيه مصري'), 'EGP');
assert.equal(detectCurrency('500 ليرة تركي'), 'TRY');
assert.equal(detectCurrency('1000 دينار ليبي'), 'LYD');
assert.equal(detectCurrency('100'), null);
console.log('PASS detect-currency: single shared converter detection');
