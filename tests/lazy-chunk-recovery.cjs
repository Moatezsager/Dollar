// Regression: production alert 2026-12-17 14:55 Tripoli, visitor render
// crash repeated 3x in 5 minutes (+2 suppressed):
//   TypeError: Cannot read properties of undefined (reading 'UsdChartPlot')
// at Lazy/Suspense, after several deploys that day.
//
// Root cause: lazyRetry reloaded only once per tab session and never
// cleared its sessionStorage flag on success. A visitor whose tab survived
// an earlier deploy had already spent the single reload, so the next
// stale-shell chunk failure threw to the full-page ErrorBoundary. The
// service worker also skipWaiting()+clients.claim()ed immediately, taking
// control of old pages whose lazy chunks the new precache no longer held.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const mod = { exports: {} };
vm.runInNewContext(
  transformSync(fs.readFileSync('src/lib/lazyRetry.ts', 'utf8'),
    { loader: 'ts', format: 'cjs', target: 'node20' }).code,
  {
    module: mod,
    exports: mod.exports,
    console,
    setTimeout,
    require: (name) => {
      assert.strictEqual(name, 'react');
      return { lazy: (factory) => factory };
    },
  },
);
const { resolveLazyModule, claimChunkRecoveryReload } = mod.exports;

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}
const Fallback = () => null;
const Chart = () => null;

(async () => {
  // 1. Reproduce the exact production shape: the chunk module resolves
  // undefined, so reading its named export throws inside the factory.
  const staleFactory = async () => {
    const module = undefined;
    return { default: module.UsdChartPlot }; // throws like production
  };
  await assert.rejects(staleFactory, /UsdChartPlot/);

  // 2. Old guard state (legacy flag already spent this session) must not
  // block recovery anymore: first failure reloads instead of crashing.
  {
    const storage = memoryStorage({ 'lazy-chunk-reloaded': '1' });
    let reloads = 0; let recovered = 0;
    const pending = resolveLazyModule(staleFactory, Fallback, {
      storage, now: () => 1_000_000,
      reload: () => { reloads += 1; },
      recover: async () => { recovered += 1; },
    });
    // Reload path keeps Suspense pending; do not await it.
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(reloads, 1, 'stale chunk triggers a recovery reload');
    assert.strictEqual(recovered, 1, 'stale shell caches dropped before reload');
    assert.strictEqual(typeof pending.then, 'function');
  }

  // 3. Missing named export (module present, export gone) also recovers.
  {
    const storage = memoryStorage();
    let reloads = 0;
    resolveLazyModule(async () => ({ default: undefined }), Fallback, {
      storage, now: () => 2_000_000,
      reload: () => { reloads += 1; }, recover: async () => {},
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(reloads, 1);
  }

  // 4. Budget is bounded: third failure inside the window degrades to the
  // local fallback, never throws, never reload-loops.
  {
    const storage = memoryStorage();
    let reloads = 0;
    const deps = {
      storage, now: () => 3_000_000,
      reload: () => { reloads += 1; }, recover: async () => {},
    };
    resolveLazyModule(staleFactory, Fallback, deps);
    resolveLazyModule(staleFactory, Fallback, deps);
    const third = await resolveLazyModule(staleFactory, Fallback, deps);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(reloads, 2, 'at most two recovery reloads per window');
    assert.strictEqual(third.default, Fallback, 'exhausted budget renders local fallback');
  }

  // 5. Success renews the budget: a later deploy in the same tab session
  // can recover again (the exact multi-deploy day that crashed).
  {
    const storage = memoryStorage();
    let reloads = 0;
    const deps = {
      storage, now: () => 4_000_000,
      reload: () => { reloads += 1; }, recover: async () => {},
    };
    resolveLazyModule(staleFactory, Fallback, deps);
    resolveLazyModule(staleFactory, Fallback, deps);
    const ok = await resolveLazyModule(async () => ({ default: Chart }), Fallback, deps);
    assert.strictEqual(ok.default, Chart);
    resolveLazyModule(staleFactory, Fallback, deps);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(reloads, 3, 'successful load clears attempts for the next deploy');
  }

  // 6. Window expiry and storage-unavailable both fail safe.
  {
    const storage = memoryStorage();
    assert.strictEqual(claimChunkRecoveryReload({ storage, now: () => 0 }), true);
    assert.strictEqual(claimChunkRecoveryReload({ storage, now: () => 0 }), true);
    assert.strictEqual(claimChunkRecoveryReload({ storage, now: () => 0 }), false);
    assert.strictEqual(
      claimChunkRecoveryReload({ storage, now: () => 11 * 60 * 1000 }), true,
      'attempts older than the window expire',
    );
    const noStorage = await resolveLazyModule(staleFactory, Fallback, {
      storage: null, reload: () => { throw new Error('must not reload'); },
    });
    assert.strictEqual(noStorage.default, Fallback, 'no storage: fallback, no loop risk');
  }

  // 7. Disciplined service-worker updates and local chart boundary.
  const sw = fs.readFileSync('public/push-sw.js', 'utf8');
  assert.ok(!sw.includes('clients.claim'), 'SW must not seize old pages');
  assert.strictEqual((sw.match(/self\.skipWaiting\(\)/g) || []).length, 1,
    'skipWaiting only from the explicit SKIP_WAITING message');
  assert.ok(!fs.readFileSync('src/main.tsx', 'utf8').includes("postMessage({ type: 'SKIP_WAITING' })"),
    'registration must not force activation mid-session');
  const grid = fs.readFileSync('src/components/rates/MainRatesGrid.tsx', 'utf8');
  assert.ok(grid.includes('SectionErrorBoundary') && grid.includes('UsdChartUnavailable'),
    'chart section degrades locally');
  assert.ok(grid.includes('module?.UsdChartPlot'), 'named export read is safe');
  assert.ok(fs.readFileSync('src/utils/autoUpdater.ts', 'utf8').includes('claimChunkRecoveryReload'),
    'vite:preloadError shares the bounded reload budget');

  console.log('PASS lazy-chunk-recovery: stale chunk reloads bounded, renews on success, degrades locally');
})().catch((error) => { console.error(error); process.exit(1); });
