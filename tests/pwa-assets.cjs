// PWA install assets contract: icons/splash files exist at declared sizes,
// manifest shortcuts land on real tabs, one install prompt only, push
// invitation only when supported, offline rates cache outlives a day.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const pngSize = f => {
  const b = fs.readFileSync(path.join(root, f));
  assert.strictEqual(b.toString('ascii', 1, 4), 'PNG', f);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

for (const size of [72, 96, 128, 144, 152, 167, 180, 192, 384, 512]) {
  assert.deepStrictEqual(pngSize(`public/icons/icon-${size}.png`), [size, size]);
}
for (const size of [192, 512]) {
  assert.deepStrictEqual(pngSize(`public/icons/maskable-${size}.png`), [size, size]);
}
assert.deepStrictEqual(pngSize('public/apple-touch-icon.png'), [180, 180]);

const index = read('index.html');
const splashLinks = [...index.matchAll(/apple-touch-startup-image[^>]*href="\/splash\/apple-splash-(\d+)x(\d+)\.png"/g)];
assert.ok(splashLinks.length >= 10, 'apple splash links');
for (const [, w, h] of splashLinks) {
  assert.deepStrictEqual(pngSize(`public/splash/apple-splash-${w}x${h}.png`), [Number(w), Number(h)]);
}

const vite = read('vite.config.ts');
for (const tab of ['main', 'gold', 'converter']) assert.ok(vite.includes(`url: '/?tab=${tab}'`), tab);
assert.ok(vite.includes("dir: 'rtl'") && vite.includes("lang: 'ar'"));
assert.ok(read('src/App.tsx').includes("get('tab')"), 'shortcut tab parsed');

// Exactly one install guidance surface; the duplicate iOS banner is gone.
assert.ok(!fs.existsSync(path.join(root, 'src/components/ui/IOSInstallPrompt.tsx')));
assert.ok(!read('src/App.tsx').includes('IOSInstallPrompt'));
const install = read('src/components/InstallPrompt.tsx');
assert.ok(install.includes('iosPromptDismissed') && install.includes("t('secondary.install.iosStep2Strong')"));
assert.ok(read('src/i18n/locales/ar/secondary.ts').includes('إضافة إلى الشاشة الرئيسية'));

// Push invitation only when push is actually supported (installed iOS),
// never as a surprise permission request.
const push = read('src/components/PushNotificationPrompt.tsx');
assert.ok(push.includes("support !== 'supported'"));
assert.ok(!push.includes('requestPermission'));

// Offline: last rates cached for days, banner dates the saved snapshot.
assert.ok(read('public/push-sw.js').includes('60 * 60 * 24 * 7'));
assert.ok(read('src/components/ui/OfflineBanner.tsx').includes("t('secondary.offline.saved'"));
assert.ok(read('src/i18n/locales/ar/secondary.ts').includes('آخر أسعار محفوظة'));
// Weak-network light mode defers history.
assert.ok(read('src/hooks/useRatesData.ts').includes('saveData'));

console.log('pwa-assets: ok');
