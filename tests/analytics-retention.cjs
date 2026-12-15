const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');

async function main() {
  const now = Date.parse('2026-12-15T12:00:00Z');
  const day = 86400000;
  const tables = {
    analytics_events: Array.from({ length: 2500 }, (_, i) => ({ id: i + 1, created_at: new Date(now - 100 * day).toISOString() }))
      .concat([{ id: 9999, created_at: new Date(now - 10 * day).toISOString() }]),
    visitor_messages: [{ id: 1, created_at: new Date(now - 200 * day).toISOString() }, { id: 2, created_at: new Date(now - 5 * day).toISOString() }],
    installs: [{ id: 1, created_at: new Date(now - 400 * day).toISOString() }, { id: 2, created_at: new Date(now - 30 * day).toISOString() }],
  };
  const cutoffs = {};
  const client = {
    from(table) {
      let cutoff = null, limit = Infinity, deleteIds = null;
      const query = {
        select() { return query; },
        lt(_column, value) { cutoff = value; cutoffs[table] = value; return query; },
        order() { return query; },
        limit(value) { limit = value; return query; },
        delete() { return query; },
        in(_column, ids) { deleteIds = ids; return query; },
        abortSignal() { return query; },
        then(resolve, reject) {
          let result;
          if (deleteIds) {
            const before = tables[table].length;
            tables[table] = tables[table].filter(row => !deleteIds.includes(row.id));
            result = { data: null, error: null, count: before - tables[table].length };
          } else {
            const rows = tables[table].filter(row => row.created_at < cutoff)
              .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, limit);
            result = { data: rows.map(row => ({ id: row.id })), error: null };
          }
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const result = await build({
    stdin: { contents: "export * from './server/services/retention.service';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolate', setup(plugin) {
      plugin.onResolve({ filter: /\/db$/ }, () => ({ path: 'db', namespace: 'mock' }));
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const supabase = null;' }));
    } }],
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);
  const { cleanupCloudRetention, RETENTION_BATCH_SIZE, RETENTION_MAX_BATCHES } = mod.exports;

  const removed = await cleanupCloudRetention(client, now);
  assert.equal(removed.analytics_events, 2500, 'all expired analytics deleted across batches');
  assert.equal(removed.visitor_messages, 1);
  assert.equal(removed.installs, 1);
  assert.equal(tables.analytics_events.length, 1, 'recent analytics kept');
  assert.equal(Date.parse(cutoffs.analytics_events), now - 90 * day, 'analytics cutoff is 90 days');
  assert.equal(Date.parse(cutoffs.visitor_messages), now - 180 * day);
  assert.equal(Date.parse(cutoffs.installs), now - 365 * day);
  assert.ok(RETENTION_BATCH_SIZE <= 1000 && RETENTION_MAX_BATCHES * RETENTION_BATCH_SIZE <= 20000, 'bounded per run');

  // Failure is safe and overlap returns the same run.
  const failing = { from() { const q = { select: () => q, lt: () => q, order: () => q, limit: () => q, abortSignal: () => q,
    then: resolve => Promise.resolve({ data: null, error: { message: 'fixture down' } }).then(resolve) }; return q; } };
  const failed = await cleanupCloudRetention(failing, now);
  assert.deepEqual(Object.values(failed), [0, 0, 0], 'failure deletes nothing and does not throw');
  assert.deepEqual(await cleanupCloudRetention(null, now), {}, 'missing Supabase is a no-op');

  console.log('PASS analytics-retention');
}

main().catch(error => { console.error(error); process.exit(1); });
