const assert = require('node:assert/strict');
const http = require('node:http');
const { build } = require('esbuild');
const express = require('express');

async function main() {
  const result = await build({
    stdin: { contents: "export * from './server/middleware/auth';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);

  const app = express();
  app.use('/api/internal/admin', mod.exports.requireWorkerSecret, (_req, res) => res.json({ success: true }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/internal/admin/messages`;
  const get = headers => new Promise((resolve, reject) => {
    http.get(base, { headers }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
  });

  try {
    delete process.env.WORKER_INTERNAL_SECRET;
    assert.equal(await get({ 'x-worker-secret': 'anything' }), 401, 'unconfigured secret must reject');
    process.env.WORKER_INTERNAL_SECRET = 'test-internal-secret';
    assert.equal(await get({}), 401, 'missing secret must reject');
    assert.equal(await get({ 'x-worker-secret': 'wrong' }), 403, 'wrong secret must reject');
    assert.equal(await get({ authorization: 'Bearer test-internal-secret' }), 401, 'bearer admin style must not pass');
    assert.equal(await get({ 'x-worker-secret': 'test-internal-secret' }), 200, 'correct secret must pass');
    console.log('PASS internal-admin secret guard');
  } finally {
    delete process.env.WORKER_INTERNAL_SECRET;
    server.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
