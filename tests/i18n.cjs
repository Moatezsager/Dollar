// Language detection, saved-choice precedence and dictionary completeness.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function loadDict(lang, part) {
  const file = path.join(__dirname, '..', 'src', 'i18n', 'locales', lang, `${part}.ts`);
  const src = fs.readFileSync(file, 'utf8');
  const body = src.replace(/^export default /, '').replace(/ as const;\s*$/, '');
  return new Function(`return (${body})`)();
}

const langs = ['ar', 'en', 'fr'];
const parts = ['main', 'secondary', 'legal'];
const dicts = {};
for (const lang of langs) {
  dicts[lang] = Object.assign({}, ...parts.map((part) => loadDict(lang, part)));
}
const arKeys = Object.keys(dicts.ar).sort();
assert.ok(arKeys.length > 150, `expected a full dictionary, got ${arKeys.length} keys`);
for (const lang of ['en', 'fr']) {
  assert.deepStrictEqual(Object.keys(dicts[lang]).sort(), arKeys, `${lang} keys must match ar exactly`);
  for (const [key, value] of Object.entries(dicts[lang])) {
    assert.ok(typeof value === 'string' && value.trim().length > 0, `${lang}.${key} is empty`);
    // No untranslated Arabic left in en/fr, except the Arabic language name itself.
    if (key !== 'lang.ar') {
      assert.ok(!/[\u0600-\u06ff]/.test(value), `${lang}.${key} still contains Arabic: ${value}`);
    }
    // Placeholders must survive translation.
    const placeholders = (dicts.ar[key].match(/\{[a-zA-Z]+\}/g) || []).sort();
    const translated = (value.match(/\{[a-zA-Z]+\}/g) || []).sort();
    assert.deepStrictEqual(translated, placeholders, `${lang}.${key} placeholders differ`);
  }
}

// Audited financial terminology spot checks.
assert.match(dicts.en['item.USD'], /cash/i);
assert.match(dicts.en['item.USD_CHECKS'], /cheques/i);
assert.match(dicts.en['item.GOLD_SCRAP_21'], /scrap gold/i);
assert.match(dicts.en['item.GOLD_CAST_24'], /cast gold/i);
assert.match(dicts.fr['item.USD'], /espèces/i);
assert.match(dicts.fr['item.USD_CHECKS'], /chèques/i);
assert.match(dicts.fr['item.GOLD_SCRAP_21'], /récupération/i);
assert.match(dicts.fr['item.GOLD_CAST_24'], /fondu/i);
assert.match(dicts.fr['rates.parallelMarket'], /marché parallèle/i);

// Detection logic mirrors src/i18n/index.tsx detectLang/normalizeLang.
function normalizeLang(value) {
  if (!value) return null;
  const base = String(value).toLowerCase().split(/[-_]/)[0];
  return ['ar', 'en', 'fr'].includes(base) ? base : null;
}
function detectLang(saved, query, browser) {
  return normalizeLang(saved) ?? normalizeLang(query) ??
    browser.map(normalizeLang).find(Boolean) ?? 'ar';
}
assert.strictEqual(detectLang('fr', 'en', ['ar-LY']), 'fr', 'saved choice wins');
assert.strictEqual(detectLang(null, 'en', ['fr-FR']), 'en', 'query wins over browser');
assert.strictEqual(detectLang(null, null, ['fr-FR', 'en']), 'fr', 'browser language detected');
assert.strictEqual(detectLang(null, null, ['de-DE', 'en-US']), 'en', 'unsupported skipped');
assert.strictEqual(detectLang(null, null, ['de-DE']), 'ar', 'Arabic fallback');
assert.strictEqual(detectLang('xx', null, []), 'ar', 'invalid saved ignored');
assert.strictEqual(normalizeLang('ar-LY'), 'ar');
assert.strictEqual(normalizeLang('FR_fr'), 'fr');

// Language switcher lives in More, not the cramped header.
const headerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Header.tsx'), 'utf8');
const moreSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MoreTabMobile.tsx'), 'utf8');
assert.ok(!headerSrc.includes('<LanguageSwitcher'), 'header must not carry the compact switcher');
assert.ok(headerSrc.includes('<LanguageCard'), 'header More menu carries the language card');
assert.ok(moreSrc.includes('<LanguageCard'), 'mobile More tab carries the language card');

console.log(`i18n: ${arKeys.length} keys complete in ar/en/fr, detection OK`);
