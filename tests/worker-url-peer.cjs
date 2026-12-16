const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');

async function main() {
  const result = await build({
    stdin: {
      contents: `
        export * from './server/services/worker-url';
        export * from './server/services/peer-monitor.service';
      `,
      resolveDir: process.cwd(), loader: 'ts'
    },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);
  const { getWorkerServerUrl, createPeerMonitor } = mod.exports;

  // Either env name alone is enough; primary wins when both are set.
  assert.equal(getWorkerServerUrl({ WORKER_SERVER_URL: 'https://a.example/' }), 'https://a.example');
  assert.equal(getWorkerServerUrl({ WORKER_URL: 'https://b.example///' }), 'https://b.example');
  assert.equal(getWorkerServerUrl({ WORKER_SERVER_URL: 'https://a.example', WORKER_URL: 'https://b.example' }), 'https://a.example');
  assert.equal(getWorkerServerUrl({ WORKER_SERVER_URL: '  ', WORKER_URL: 'https://b.example' }), 'https://b.example');
  assert.equal(getWorkerServerUrl({}), '');

  // Peer watch: one failure silent, second alerts, repeat suppressed, recovery once.
  const alerts = [];
  let up = false;
  const seenUrls = [];
  let now = 1_000_000;
  const monitor = createPeerMonitor({
    peerName: 'خدمة Worker',
    url: () => 'https://worker.example',
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      if (!up) throw new Error('connect ECONNREFUSED');
      if (up === 'html') return { ok: true, status: 200, json: async () => { throw new Error('not json'); } };
      return { ok: true, status: 200, json: async () => ({ status: 'online' }) };
    },
    alert: async (kind, detail) => { alerts.push({ kind, detail }); return true; },
    now: () => now,
  });
  await monitor.check();
  assert.equal(alerts.length, 0, 'single failure must not alert');
  await monitor.check();
  assert.equal(alerts.length, 1, 'second consecutive failure alerts');
  assert.equal(alerts[0].kind, 'down');
  await monitor.check();
  assert.equal(alerts.length, 1, 'repeat suppressed until reminder window');
  now += 6 * 60 * 60 * 1000;
  await monitor.check();
  assert.equal(alerts.length, 2, 'reminder after 6 hours');
  up = true;
  await monitor.check();
  assert.equal(alerts.length, 3);
  assert.equal(alerts[2].kind, 'recovered');
  await monitor.check();
  assert.equal(alerts.length, 3, 'recovery sent once');
  assert.equal(monitor.status().ok, true);
  assert.ok(seenUrls.every(u => u.endsWith('/api/health')), 'peer check hits the JSON health route, not the SPA shell');
  up = 'html';
  await monitor.check();
  assert.equal(monitor.status().ok, false, 'a 200 HTML shell is not health');

  console.log('PASS worker-url unification + peer monitor (96 checks/day)');
}

main().catch(error => { console.error(error); process.exit(1); });
