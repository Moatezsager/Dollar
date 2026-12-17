const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { build } = require('esbuild');

async function main() {
  let reads = 0, writes = [], localWrites = [], rows = [], remoteFailure = false;
  globalThis.__analytics = {
    config: { enableUserTracking: true },
    db: { prepare: () => ({ all: () => rows, run: (...values) => localWrites.push(values) }) },
    supabase: { from() {
      let offset = 0, last = 999, event;
      const query = {
        select() { return query; }, gte() { return query; }, lte() { return query; }, order() { return query; },
        range(start, end) { offset = start; last = end; return query; }, abortSignal() { return query; },
        insert(value) { event = value; return query; },
        then(resolve, reject) {
          if (event) writes.push(...event); else reads++;
          return Promise.resolve({ data: rows.slice(offset, last + 1), error: remoteFailure ? { message: 'fixture' } : null }).then(resolve, reject);
        }
      }; return query;
    } }
  };
  const result = await build({ stdin: { contents: "export * from './server/services/analytics.service'; export * from './server/services/analytics-tracking';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolate', setup(plugin) {
      plugin.onResolve({ filter: /\/(db|config)$/ }, args => ({ path: path.basename(args.path), namespace: 'mock' }));
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: args.path === 'db'
        ? 'export const db = globalThis.__analytics.db; export const supabase = globalThis.__analytics.supabase;'
        : 'export const appConfig = globalThis.__analytics.config;' }));
    } }] });
  const mod = new Module(path.join(process.cwd(), 'tests', 'analytics-isolated.cjs'), module); mod.filename = mod.id; mod.paths = module.paths;
  mod._compile(result.outputFiles[0].text, mod.filename);
  const { summarizeAnalytics, analyticsWindow, tripoliDaySqlRange, readAnalytics, recordPageview, recordEvents, analyticsWriteHealth } = mod.exports;
  const now = Date.parse('2026-10-14T10:00:00Z');
  const event = (created_at, visitor_id = 'one', session_id = 'first') => ({ created_at, visitor_id, session_id, page_path: '/?secret=hidden', referrer: 'https://example.com/path?secret=x', device_type: 'Mobile' });
  assert.equal(new Date(analyticsWindow(1, now).start).toISOString(), '2026-10-13T22:00:00.000Z');
  // "Today" bounds for UTC SQLite timestamps follow the Tripoli day.
  assert.deepEqual(tripoliDaySqlRange(now), { from: '2026-10-13 22:00:00', to: '2026-10-14 22:00:00' });
  assert.deepEqual(tripoliDaySqlRange(Date.parse('2026-10-14T23:30:00Z')),
    { from: '2026-10-14 22:00:00', to: '2026-10-15 22:00:00' }, '01:30 Tripoli is already the next day');
  const summary = summarizeAnalytics([
    event('2026-10-13T22:00:00Z'), event('2026-10-14 01:00:00', 'one', 'second'),
    event('2026-10-14T02:00:00Z', 'two'), event('2026-10-13T03:00:00Z'),
    event('2026-10-15T01:00:00Z'), event('invalid'), { ...event('2026-10-14T01:00:00Z'), device_type: 'Bot' }
  ], 1, now, true);
  assert.equal(summary.summary.totalPageviews, 3);
  assert.equal(summary.summary.totalVisitors, 2);
  assert.equal(summary.summary.sessions, 3);
  assert.equal(summary.summary.returningVisitors, 0, 'two sessions on one day is not a returning visitor');
  assert(summary.definitions.totalVisitors.includes('ليست أشخاصاً'));
  // Returning means seen on distinct Tripoli days; a second tab/session
  // on the same day does not qualify. Unknown labels normalize honestly.
  const chrome = { browser_name: 'Chrome' };
  const multiDay = summarizeAnalytics([
    { ...event('2026-10-12T08:00:00Z', 'one', 's1'), browser_name: 'Unknown' },
    { ...event('2026-10-13T08:00:00Z', 'one', 's2'), ...chrome },
    { ...event('2026-10-13T09:00:00Z', 'two', 'tab-a'), ...chrome },
    { ...event('2026-10-13T09:05:00Z', 'two', 'tab-b'), ...chrome }
  ], 7, now, true);
  assert.equal(multiDay.summary.returningVisitors, 1);
  assert.equal(multiDay.summary.sessions, 4);
  assert.equal(multiDay.browsers['غير معروف'], 1);
  assert.equal(summary.summary.pageviewGrowth, 200);
  assert.deepEqual(summary.trend, [{ date: '2026-10-14', pageviews: 3, visitors: 2 }]);
  assert.deepEqual(summary.pages, { '/': 3 });
  assert.deepEqual(summary.sources, { 'example.com': 3 });
  assert.equal(summarizeAnalytics([], 7, now, true).trend.length, 7);
  assert.equal(summarizeAnalytics([], 7, now, true).summary.pageviewGrowth, null);
  // Sections, interactions and session quality: gold/converter are real
  // sections, /event rows never inflate pageviews or sessions.
  const rich = summarizeAnalytics([
    { ...event('2026-10-13T08:00:00Z', 'old', 's0'), page_path: '/' },
    { ...event('2026-10-14T07:00:00Z', 'one', 's1'), page_path: '/' },
    { ...event('2026-10-14T07:10:00Z', 'one', 's1'), page_path: '/gold' },
    { ...event('2026-10-14T07:20:00Z', 'one', 's1'), page_path: '/converter' },
    { ...event('2026-10-14T07:21:00Z', 'one', 's1'), page_path: '/event/item_view:USD' },
    { ...event('2026-10-14T07:22:00Z', 'one', 's1'), page_path: '/event/search' },
    { ...event('2026-10-14T08:00:00Z', 'two', 's2'), page_path: '/gold' }
  ], 1, now, true);
  assert.equal(rich.summary.totalPageviews, 4, 'interactions are not pageviews');
  assert.equal(rich.pages['/gold'], 2); assert.equal(rich.pages['/converter'], 1);
  assert.equal(rich.interactions.total, 2);
  assert.equal(rich.interactions.items.USD, 1); assert.equal(rich.interactions.actions.search, 1);
  assert.equal(rich.summary.sessions, 2);
  assert.equal(rich.summary.avgPagesPerSession, 2);
  assert.equal(rich.summary.singlePageSessionPct, 50);
  assert.equal(rich.summary.medianSessionMinutes, 20);
  assert.equal(rich.summary.newVisitors, 2, 'neither appeared in previous window');
  assert.equal(rich.entryPages['/'], 1); assert.equal(rich.entryPages['/gold'], 1);
  assert.equal(rich.hourly[9].pageviews, 3, '07:00Z is 09:00 Tripoli');
  assert.equal(rich.summary.peakHour, 9);
  assert.equal(rich.weekdays.reduce((sum, d) => sum + d.pageviews, 0), 4);
  assert(rich.definitions.interactions.includes('منفصلة'));
  rows = Array.from({ length: 1501 }, (_, id) => ({ ...event(new Date().toISOString(), 'visitor' + id), id }));
  const reports = await Promise.all([readAnalytics(7), readAnalytics(7)]);
  assert.equal(reads, 2, 'Two pages, not two independent report queries');
  assert.equal(reports[0].summary.totalVisitors, 1501);
  await readAnalytics(7); assert.equal(reads, 2, 'Cached report makes no reads');
  rows = Array.from({ length: 11000 }, (_, id) => ({ ...event(new Date().toISOString(), 'visitor' + id), id }));
  const capped = await readAnalytics(30);
  assert.equal(capped.truncated, true); assert.equal(capped.summary.totalPageviews, 10000); assert.equal(capped.previous, null);
  remoteFailure = true; rows = [];
  const fallback = await readAnalytics(1); assert.equal(fallback.source, 'local'); assert.equal(fallback.previous, null);
  remoteFailure = false;
  const req = { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' },
    body: { visitorId: 'visitor-1234567890', sessionId: 'session-1234567890', pagePath: '/', referrer: 'https://example.com/private?token=hidden' } };
  const send = async (request, handler = recordPageview) => {
    let status;
    const res = { setHeader() {}, sendStatus(code) { status = code; }, status(code) { status = code; return res; }, set() { return res; }, end() {} };
    await handler(request, res); return status;
  };
  assert.equal(await send(req), 204); assert.equal(writes.length, 1); assert.equal(localWrites.length, 1);
  assert.equal(writes[0].referrer, 'https://example.com'); assert.equal(writes[0].os_name, 'iOS');
  assert.equal(await send(req), 204); assert.equal(writes.length, 1);
  assert.equal(await send({ ...req, body: { ...req.body, pagePath: '/admin' } }), 400);
  // A device id valid for the socket log (8-100) is valid for analytics too.
  assert.equal(await send({ ...req, body: { visitorId: 'dev-1234', sessionId: 'ses-1234', pagePath: '/terms', referrer: '' } }), 204);
  assert.equal(await send({ ...req, body: { ...req.body, visitorId: {} } }), 400);
  assert.equal(await send({ ...req, headers: { dnt: '1' } }), 204);
  assert.equal(await send({ ...req, headers: { 'sec-gpc': '1' } }), 204);
  assert.equal(await send({ ...req, headers: { 'user-agent': 'iPhone Googlebot' } }), 204);
  globalThis.__analytics.config.enableUserTracking = false;
  await send({ ...req, body: { ...req.body, pagePath: '/api' } }); assert.equal(writes.length, 2);
  globalThis.__analytics.config.enableUserTracking = true; remoteFailure = true;
  await send({ ...req, body: { ...req.body, pagePath: '/about' } });
  assert.equal(analyticsWriteHealth.localOnly, 1);
  assert.equal(localWrites.length, 3, 'Remote outage preserves local recording and exposes health warning');
  remoteFailure = false;
  await send({ headers: { 'user-agent': 'curl/8.0', host: 'example.com' },
    body: { visitorId: 'visitor-unknown1', sessionId: 'session-unknown1', pagePath: '/', referrer: 'https://example.com/from-own-site' } });
  const unknownEvent = writes.at(-1);
  assert.equal(unknownEvent.device_type, 'Unknown', 'unclassifiable agents are not invented as Desktop');
  assert.equal(unknownEvent.referrer, '', 'same-site referrer is not a traffic source');
  const writesBefore = writes.length;
  const eventReq = { headers: req.headers, body: { visitorId: 'visitor-1234567890', sessionId: 'session-1234567890', events: ['item_view:USD', 'search', 'search', 'link:telegram'] } };
  assert.equal(await send({ ...eventReq, body: eventReq.body }, recordEvents), 204);
  assert.equal(writes.length, writesBefore + 3, 'batch dedupes within itself, one insert');
  assert.equal(await send({ ...eventReq, body: eventReq.body }, recordEvents), 204);
  assert.equal(writes.length, writesBefore + 3, '30s server dedupe per event');
  assert.equal(await send({ ...eventReq, body: { ...eventReq.body, events: ['evil<script>'] } }, recordEvents), 400);
  assert.equal(await send({ ...eventReq, body: { ...eventReq.body, events: Array(21).fill('share') } }, recordEvents), 400);
  console.log('PASS: Tripoli dates, distinct visitors/sessions, growth, missing days, pagination, cap, coalesced cache, fallback, ingestion validation, privacy, bots and duplicate suppression.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
