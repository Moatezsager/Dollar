// Web improvements contract: self-hosted font (no Google Fonts request),
// light first-paint logo, canonical/OG/JSON-LD with official handles,
// robots/sitemap, and phone-scheme theme default with manual override.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

// Speed: no external font request anywhere in the visitor path.
const css = read('src/index.css');
assert.ok(!css.includes('fonts.googleapis.com'), 'no Google Fonts import');
assert.ok(css.includes('@font-face') && css.includes('/fonts/Cairo-subset.woff2'), 'self-hosted Cairo');
assert.ok(css.includes('font-display: swap'), 'font swap');
const fontSize = fs.statSync(path.join(root, 'public/fonts/Cairo-subset.woff2')).size;
assert.ok(fontSize < 160 * 1024, `subset font stays light (${fontSize})`);
assert.ok(!read('server/middleware/security.ts').includes('fonts.googleapis.com'), 'CSP no google fonts');
assert.ok(!read('public/push-sw.js').includes('googleapis'), 'SW no google fonts route');
assert.ok(read('public/push-sw.js').includes("font-cache"), 'SW caches local font');

// First paint logo is the small icon, not the 2000px original.
const index = read('index.html');
assert.ok(index.includes('src="/icons/icon-192.png"'), 'splash light logo');
assert.ok(!index.includes('src="/logo.png"'), 'no heavy splash logo');
assert.ok(read('src/components/Header.tsx').includes('/icons/icon-192.png'), 'header light logo');
assert.ok(index.includes('rel="preload" href="/fonts/Cairo-subset.woff2"'), 'font preload');

// Social + search: canonical, locale, honest structured data, official links.
assert.ok(index.includes('rel="canonical" href="https://dollar-price-qp14.onrender.com/"'), 'canonical');
assert.ok(index.includes('og:locale" content="ar_LY"'), 'og locale');
assert.ok(index.includes('application/ld+json'), 'json-ld');
assert.ok(index.includes('https://t.me/libya_index_dollar'), 'official telegram');
assert.ok(index.includes('https://www.facebook.com/libyaindex'), 'official facebook');
const robots = read('public/robots.txt');
assert.ok(robots.includes('Disallow: /api/') && robots.includes('Sitemap:'), 'robots');
const sitemap = read('public/sitemap.xml');
assert.ok(sitemap.includes('<loc>https://dollar-price-qp14.onrender.com/</loc>'), 'sitemap root');
assert.ok(sitemap.includes('/telegram</loc>'), 'sitemap telegram');
assert.ok(!sitemap.includes('2026-09-20'), 'no stale lastmod');

// Theme: phone scheme by default, saved manual choice wins.
assert.ok(read('public/theme.js').includes('prefers-color-scheme: light'), 'theme.js system scheme');
assert.ok(read('src/main.tsx').includes('prefers-color-scheme: light'), 'main system scheme');
assert.ok(read('public/splash.css').includes('[data-theme="light"]'), 'light splash');

console.log('web-improvements: ok');
