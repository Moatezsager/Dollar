const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const http = require('node:http');
const path = require('node:path');
const Module = require('node:module');
const { transformSync, build } = require('esbuild');
const { io: connect } = require('socket.io-client');

const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function fixture(fetcher) {
  let now = Date.now();
  const mod = { exports: {} };
  vm.runInNewContext(transformSync(fs.readFileSync('server/services/visitor-details.service.ts', 'utf8'), { loader: 'ts', format: 'cjs' }).code, {
    module: mod, exports: mod.exports, require, fetch: fetcher, AbortSignal,
    Date: class extends Date { static now() { return now; } }
  });
  return { ...mod.exports, advance: ms => { now += ms; } };
}
async function main() {
  let requests = 0, fail = false;
  let lastLocationUrl = '';
  const details = fixture(async (url, options) => {
    requests++; lastLocationUrl = url;
    assert(url.startsWith('https://ipwho.is/')); assert(options.signal); assert.equal(options.redirect, 'error');
    assert(!/city|region/.test(url), 'city/region are not even requested');
    if (fail) throw Error('fixture offline');
    return { ok: true, status: 200, json: async () => ({ success: true, country: 'Libya', country_code: 'LY', region: 'Tripoli District', city: 'Tripoli', connection: { isp: 'Libya Telecom', org: 'LTT', asn: 212238 } }) };
  });
  const reduced = details.describeVisitor(android);
  assert.equal(reduced.deviceModel, ''); assert(!reduced.os.includes('10')); assert.equal(reduced.deviceType, 'Mobile');
  assert(details.describeVisitor(android.replace('Android 10; K', 'Android 14; SM-S918B')).deviceName.includes('Samsung'));
  const iphone = details.describeVisitor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1');
  assert(iphone.os.startsWith('iOS')); assert.equal(iphone.deviceName, 'Apple iPhone');
  assert(details.describeVisitor(android + ' OPR/90.0').browser.startsWith('Opera'));
  assert.equal(details.describeVisitor('').deviceType, 'Unknown');
  const hinted = details.describeVisitor(android, { 'sec-ch-ua-model': '"SM-S918B"', 'sec-ch-ua-platform': '"Android"',
    'sec-ch-ua-platform-version': '"14.0.0"', 'sec-ch-ua-mobile': '?1', 'accept-language': 'ar-LY,ar;q=0.9' });
  assert.equal(hinted.deviceModel, 'SM-S918B'); assert.equal(hinted.os, 'Android 14'); assert.equal(hinted.osVersion, '14');
  assert.equal(hinted.language, 'ar-LY'); assert.equal(hinted.browserName, 'Mobile Chrome'); assert(hinted.browserVersion.startsWith('130'));
  const samsung = details.describeVisitor(android.replace('Android 10; K', 'Android 14; SM-S918B'));
  assert.equal(samsung.deviceVendor, 'Samsung'); assert.equal(samsung.osName, 'Android');
  const win11 = details.describeVisitor('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
    { 'sec-ch-ua-platform': '"Windows"', 'sec-ch-ua-platform-version': '"15.0.0"' });
  assert.equal(win11.os, 'Windows 11'); assert.equal(win11.deviceType, 'Desktop');
  // Duplicate records for one deviceId merge; distinct ids never do.
  const merged = details.mergeVisitorLogs([
    { deviceId: 'dev-a', deviceName: 'جهاز Android', deviceModel: '', visits: 3, connections: 4, isOnline: false,
      firstVisit: '2026-12-10T10:00:00.000Z', timestamp: '2026-12-10T10:00:00.000Z', last_active: '2026-12-10T11:00:00.000Z',
      pages: [{ path: '/', views: 2, lastSeenAt: '2026-12-10T11:00:00.000Z' }] },
    { deviceId: 'dev-a', deviceName: 'SM-S918B', deviceModel: 'SM-S918B', modelSource: 'browser', visits: 2, connections: 3, isOnline: true,
      firstVisit: '2026-12-12T10:00:00.000Z', timestamp: '2026-12-12T10:00:00.000Z', last_active: '2026-12-12T10:05:00.000Z',
      currentPage: '/about', pages: [{ path: '/', views: 1, lastSeenAt: '2026-12-12T10:00:00.000Z' },
        { path: '/about', views: 1, lastSeenAt: '2026-12-12T10:05:00.000Z' }] },
    { deviceId: 'dev-b', visits: 1, connections: 1, timestamp: '2026-12-12T10:00:00.000Z', last_active: '2026-12-12T10:00:00.000Z' }
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].visits, 5); assert.equal(merged[0].connections, 7);
  assert.equal(merged[0].firstVisit, '2026-12-10T10:00:00.000Z');
  assert.equal(merged[0].deviceModel, 'SM-S918B'); assert.equal(merged[0].isOnline, true);
  assert.equal(merged[0].pageViews, 4); assert.equal(merged[0].currentPage, '/about');
  assert.equal(details.normalizeVisitorPage('/about'), '/about');
  assert.equal(details.normalizeVisitorPage('/admin'), null);
  assert.equal(details.describeVisitor(android + ' Googlebot').deviceType, 'Bot');
  // Render/Cloudflare chain: [forged..., real client, CF edge], peer is
  // Render's private ingress. The old rightmost-public rule returned the
  // rotating edge address (104.23.160.178 here) — the random-location bug.
  const renderChain = { 'x-forwarded-for': '1.2.3.4, 8.8.8.8, 104.23.160.178', 'cf-connecting-ip': '8.8.8.8' };
  assert.equal(details.visitorIp(renderChain, '10.0.0.1'), '8.8.8.8', 'edge header wins over forged XFF');
  assert.equal(details.visitorIp({ 'x-forwarded-for': renderChain['x-forwarded-for'] }, '10.0.0.1'), '8.8.8.8',
    'XFF fallback skips the edge hop, ignores forged entries');
  assert.equal(details.visitorIp({ 'x-forwarded-for': '8.8.8.8, 104.23.160.178' }, '10.0.0.1'), '8.8.8.8');
  assert.equal(details.visitorIp({ 'true-client-ip': '8.8.4.4', 'x-forwarded-for': '1.2.3.4, 104.23.160.178' }, '10.0.0.1'), '8.8.4.4');
  assert.equal(details.visitorIp({ 'x-forwarded-for': '8.8.8.8' }, '127.0.0.1'), '8.8.8.8', 'single-hop/local fallback');
  assert.equal(details.visitorIp({}, '::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(details.visitorIp({ 'x-forwarded-for': 'https://example.com' }), '');
  // Direct public peer (no platform ingress): forwarded headers are
  // client-controlled and must not spoof the address...
  assert.equal(details.visitorIp(renderChain, '9.9.9.9'), '9.9.9.9', 'edge headers ignored for a direct public peer, however consistent');
  // Same page re-reported within 30s (reconnect/second tab) is presence,
  // not another pageview; after the window it counts again.
  const pageLog = { pages: [], pageViews: 0 };
  details.applyVisitorPage(pageLog, '/', '2026-12-16T10:00:00.000Z');
  details.applyVisitorPage(pageLog, '/', '2026-12-16T10:00:10.000Z');
  assert.equal(pageLog.pageViews, 1, 'reconnect replay does not inflate pageViews');
  details.applyVisitorPage(pageLog, '/', '2026-12-16T10:01:00.000Z');
  assert.equal(pageLog.pageViews, 2);
  for (const ip of ['', 'bad', '127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '100.64.0.1', '169.254.169.254', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '2001:db8::1', '224.0.0.1']) await details.locateVisitor(ip);
  assert.equal(requests, 0, 'No private/reserved/invalid address leaves the server');
  const locations = await Promise.all([details.locateVisitor('8.8.8.8'), details.locateVisitor('8.8.8.8')]);
  assert.equal(requests, 1); assert.equal(locations[0].locationStatus, 'approximate');
  // Country of the network only: the provider city (Tripoli here) must
  // never surface as the visitor's city.
  assert.equal(locations[0].locationAccuracy, 'country'); assert.equal(locations[0].locationCity, '');
  assert.equal(locations[0].locationRegion, ''); assert.equal(locations[0].locationCountryCode, 'LY');
  assert(locations[0].location.includes('ليبيا') && locations[0].location.includes('دولة الشبكة'));
  assert.equal(locations[0].networkProvider, 'Libya Telecom'); assert.equal(locations[0].networkAsn, 'AS212238');
  const countryOnly = fixture(async () => ({ ok: true, status: 200,
    json: async () => ({ success: true, country: 'Libya', country_code: 'LY', region: '', city: '' }) }));
  const countryLocation = await countryOnly.locateVisitor('8.8.4.4');
  assert.equal(countryLocation.locationAccuracy, 'country'); assert.equal(countryLocation.locationCity, '');
  // Edge country header: no external request at all; XX/T1 fall through.
  let edgeRequests = 0;
  const edge = fixture(async () => { edgeRequests++; return { ok: true, status: 200,
    json: async () => ({ success: true, country: 'Libya', country_code: 'LY' }) }; });
  const edgeLocation = await edge.locateVisitor('8.8.8.8', 'LY');
  assert.equal(edgeRequests, 0, 'CF-IPCountry needs no provider lookup');
  assert.equal(edgeLocation.locationAccuracy, 'country'); assert.equal(edgeLocation.locationCountryCode, 'LY');
  await edge.locateVisitor('8.8.4.4', 'XX'); assert.equal(edgeRequests, 1, 'XX is not a country');
  await edge.locateVisitor('1.1.1.1', 'T1'); assert.equal(edgeRequests, 2, 'T1 (Tor) is not a country');
  const localLocation = await countryOnly.locateVisitor('192.168.1.5');
  assert.equal(localLocation.locationAccuracy, 'local');
  await details.locateVisitor('8.8.8.8'); assert.equal(requests, 1);
  fail = true; assert.equal((await details.locateVisitor('1.1.1.1')).locationStatus, 'unavailable');
  await details.locateVisitor('1.1.1.1'); assert.equal(requests, 2, 'Failures also cached');
  details.advance(16 * 60000); await details.locateVisitor('1.1.1.1'); assert.equal(requests, 3);
  let release;
  const blocked = fixture(() => new Promise(resolve => { release = () => resolve({ ok: false, status: 503 }); }));
  const first = blocked.locateVisitor('8.8.8.8'); const releaseFirst = release;
  const second = blocked.locateVisitor('1.1.1.1'); const releaseSecond = release;
  assert.equal((await blocked.locateVisitor('9.9.9.9')).locationStatus, 'limited');
  releaseFirst(); releaseSecond(); await Promise.all([first, second]);
  let count = 0;
  const budget = fixture(async () => { count++; return { ok: false, status: 503 }; });
  for (let i = 1; i <= 21; i++) await budget.locateVisitor('8.8.4.' + i);
  assert.equal(count, 20);
  budget.advance(60001); await budget.locateVisitor('8.8.4.22'); assert.equal(count, 21);
  const quota = fixture(async () => ({ ok: false, status: 429 }));
  await quota.locateVisitor('8.8.8.8');
  assert.equal((await quota.locateVisitor('1.1.1.1')).locationStatus, 'limited');
  console.log('PASS device parsing, reduced-UA honesty, proxy IP, private addresses, HTTPS, caching, concurrency and quota limits');

  const state = { config: { enableUserTracking: true, terms: [] }, logs: [], lookups: [], rates: { parallel: { USD: 10 }, official: { USD: 6 }, lastUpdated: new Date().toISOString() } };
  global.__visitorFixture = { ...state, describeVisitor: details.describeVisitor, visitorIp: details.visitorIp,
    mergeVisitorLogs: details.mergeVisitorLogs, applyVisitorPage: details.applyVisitorPage, normalizeVisitorPage: details.normalizeVisitorPage };
  const mocks = {
    config: 'export const appConfig = globalThis.__visitorFixture.config; export const getAdminSafeConfig = () => ({ ...appConfig });',
    'maintenance.service': 'export const userLogs = globalThis.__visitorFixture.logs;',
    state: 'export const rates = globalThis.__visitorFixture.rates;',
    version: "export const serverStartTime = new Date(); export const getAppBuildSignature = () => 'fixture';",
    helpers: 'export const obfuscateData = value => value;',
    auth: "export const isAdminTokenValid = token => token === 'fixture-admin';",
    'push.service': 'export const queueRatePush = () => {};',
    'visitor-details.service': `export const {describeVisitor,visitorIp,mergeVisitorLogs,applyVisitorPage,normalizeVisitorPage} = globalThis.__visitorFixture;
      export async function locateVisitor(ip) { globalThis.__visitorFixture.lookups.push(ip); await new Promise(r=>setTimeout(r,5));
        return {location:'ليبيا — دولة الشبكة تقريبية',locationStatus:'approximate',locationAccuracy:'country',locationCity:'',locationRegion:'',locationCountry:'Libya',locationCountryCode:'LY',networkProvider:'Fixture ISP',networkAsn:'AS1'}; }`
  };
  const built = await build({ entryPoints: ['server/socket/socket.service.ts'], bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolate', setup(p) {
      p.onResolve({ filter: /^\./ }, args => mocks[path.basename(args.path)] ? { path: path.basename(args.path), namespace: 'mock' } : undefined);
      p.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'ts' }));
    } }] });
  const mod = new Module(path.join(process.cwd(), 'tests/visitor-isolated.cjs'), module);
  mod.paths = module.paths; mod._compile(built.outputFiles[0].text, mod.id);
  const server = http.createServer(), io = mod.exports.initSocketIO(server), clients = [];
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  async function client(id, options = {}) {
    const socket = connect(url, { autoConnect: false, transports: ['websocket'], query: id ? { deviceId: id } : {},
      extraHeaders: { 'user-agent': android, 'accept-language': 'ar-LY,ar;q=0.9',
        'x-forwarded-for': options.ip || '1.2.3.4, 8.8.8.8, 104.23.160.178', 'cf-connecting-ip': options.cfIp || '8.8.8.8', ...options.headers }, auth: options.auth || {} });
    clients.push(socket); socket.on('visitor_details_request', () => socket.emit('visitor_device',
      { model: options.model || 'SM-S918B', platformVersion: '14.0.0', screenWidth: 1080, screenHeight: 2340,
        language: 'ar-LY', page: options.page || '/' }));
    socket.receivedPrices = []; socket.on('rates_update', data => socket.receivedPrices.push(data));
    socket.onlineCounts = []; socket.on('online_count', data => socket.onlineCounts.push(data.count));
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); socket.connect(); });
    await pause(60); return socket;
  }
  try {
    const publicLogs = [];
    const one = await client('device-one'); one.on('user_logs', data => publicLogs.push(data));
    assert(one.onlineCounts.length >= 1 && one.onlineCounts[0] >= 1, 'online count sent on connect, no polling needed');
    await client('device-two');
    assert.equal(state.logs.length, 2, 'Separate devices sharing an IP/UA remain separate');
    assert.equal(state.logs[0].ip, '8.8.8.8'); assert.equal(state.logs[0].deviceModel, 'SM-S918B');
    const firstVisit = state.logs.find(l => l.deviceId === 'device-one').firstVisit;
    await client('device-one'); assert.equal(state.logs.length, 2);
    const deviceOne = state.logs.find(l => l.deviceId === 'device-one');
    assert.equal(deviceOne.visits, 1, 'Second tab/reconnect is a connection, not a new visit');
    assert.equal(deviceOne.connections, 2); assert.equal(deviceOne.firstVisit, firstVisit);
    assert.equal(deviceOne.os, 'Android 14'); assert.equal(deviceOne.language, 'ar-LY');
    assert.equal(deviceOne.screenWidth, 1080); assert.equal(deviceOne.currentPage, '/');
    assert.equal(deviceOne.locationAccuracy, 'country'); assert.equal(deviceOne.locationCity, '');
    assert.equal(deviceOne.pageViews, 1, 'second tab/reconnect does not recount the same page'); assert.equal(deviceOne.networkProvider, 'Fixture ISP');
    one.disconnect(); await pause(30); assert.equal(state.logs.find(l => l.deviceId === 'device-one').isOnline, true, 'Other tab remains online');
    const lookups = state.lookups.length;
    for (const options of [{ auth: { tracking: false } }, { headers: { dnt: '1' } }, { headers: { 'sec-gpc': '1' } }]) {
      const privateClient = await client('private-device', options); assert(privateClient.receivedPrices.length);
    }
    assert.equal(state.logs.length, 2); assert.equal(state.lookups.length, lookups);
    state.config.enableUserTracking = false; await client('disabled-device'); assert.equal(state.logs.length, 2);
    state.config.enableUserTracking = true;
    await client('invalid-model', { model: '<img src=x onerror=alert(1)>' });
    assert.equal(state.logs[0].deviceModel, '');
    assert.equal(publicLogs.length, 0, 'No admin room: visitor logs are never broadcast');
    // Same device from a different IP/session stays one record.
    const beforeIpChange = state.logs.length;
    const roamed = await client('device-one', { ip: '9.9.9.9, 104.23.160.99', cfIp: '9.9.9.9', page: '/about' });
    assert.equal(state.logs.length, beforeIpChange, 'IP change must not duplicate the device');
    const roamedLog = state.logs.find(l => l.deviceId === 'device-one');
    assert.equal(roamedLog.ip, '9.9.9.9'); assert.equal(roamedLog.firstVisit, firstVisit);
    assert.equal(roamedLog.currentPage, '/about');
    assert(roamedLog.pages.some(p => p.path === '/about' && p.views >= 1));
    roamed.emit('visitor_page', { page: '/contact' }); await pause(30);
    assert.equal(roamedLog.currentPage, '/contact');
    roamed.emit('visitor_page', { page: '/admin' }); await pause(30);
    assert.equal(roamedLog.currentPage, '/contact', 'Unknown pages are rejected');
    // Rapid page flipping is throttled per socket and cannot inflate views.
    const viewsBefore = roamedLog.pageViews;
    for (let i = 0; i < 20; i++) roamed.emit('visitor_page', { page: i % 2 ? '/about' : '/contact' });
    await pause(30);
    assert(roamedLog.pageViews - viewsBefore <= 1, 'visitor_page spam throttled');
    // No validated deviceId: live prices still flow, no device card is made,
    // and reconnecting cannot pile up duplicate ephemeral records.
    const noIdCount = state.logs.length;
    const anon = await client(undefined); assert(anon.receivedPrices.length);
    const anonAgain = await client('x'); assert(anonAgain.receivedPrices.length);
    assert.equal(state.logs.length, noIdCount, 'Ephemeral socket ids never become device records');
    // Pre-existing duplicates for one device collapse on its next connect,
    // preserving earliest first visit and summed counters.
    const oldIso = new Date(Date.now() - 2 * 3600000).toISOString();
    state.logs.push(
      { id: 'legacy-dup', deviceId: 'legacy-dup', ip: '8.8.8.8', userAgent: android, deviceType: 'Mobile',
        deviceName: 'جهاز Android', deviceModel: '', timestamp: oldIso, last_active: oldIso, firstVisit: oldIso,
        visits: 3, connections: 4, isOnline: false, pages: [{ path: '/', views: 2, lastSeenAt: oldIso }] },
      { id: 'legacy-dup', deviceId: 'legacy-dup', ip: '8.8.8.8', userAgent: android, deviceType: 'Mobile',
        deviceName: 'SM-S918B', deviceModel: 'SM-S918B', timestamp: oldIso, last_active: oldIso, firstVisit: oldIso,
        visits: 2, connections: 3, isOnline: false, pages: [] });
    await client('legacy-dup');
    const legacy = state.logs.filter(l => l.deviceId === 'legacy-dup');
    assert.equal(legacy.length, 1, 'Legacy duplicates merged into one card');
    assert.equal(legacy[0].visits, 6, 'Summed visits plus the new session after 2h away');
    assert.equal(legacy[0].connections, 8); assert.equal(legacy[0].firstVisit, oldIso);
    console.log('PASS real Socket.IO: no log broadcast, DNT/GPC/config opt-out, live rates, same-IP devices, multiple tabs, validated model');
    // More than 200 devices online at once: online records are never
    // evicted to enforce the snapshot cap.
    state.logs.forEach(log => { log.isOnline = true; });
    const beforeCap = state.logs.length;
    for (let i = 0; i < 200; i++) state.logs.push({ id: 'cap-' + i, deviceId: 'cap-' + i, ip: '8.8.8.8',
      userAgent: android, deviceType: 'Mobile', deviceName: 'x', timestamp: oldIso, last_active: oldIso,
      firstVisit: oldIso, visits: 1, connections: 1, isOnline: true, pages: [] });
    await client('cap-newcomer');
    assert.equal(state.logs.length, beforeCap + 201, 'no online record evicted for the cap');
    assert(state.logs.some(log => log.deviceId === 'cap-0'));
    console.log('PASS identity: IP/session change keeps one record, no-id sockets make no card, legacy duplicates merge, pages/screen/language recorded');
  } finally { clients.forEach(s => s.disconnect()); await new Promise(resolve => io.close(resolve)); delete global.__visitorFixture; }
}
async function clientIpRateLimit() {
  // Per-IP limits must key on the visitor, not the rotating CF edge:
  // same visitor through another edge/forged XFF shares one bucket,
  // a different visitor behind the same edge gets their own.
  const express = require('express');
  const { rateLimit } = require('express-rate-limit');
  const built = await build({ stdin: { contents: "export { clientIpMiddleware } from './server/middleware/security';",
      resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'isolate', setup(p) {
      p.onResolve({ filter: /\/config$/ }, () => ({ path: 'config', namespace: 'mock' }));
      p.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const appConfig = {};', loader: 'ts' }));
    } }] });
  const mod = new Module(path.join(process.cwd(), 'tests/security-isolated.cjs'), module);
  mod.paths = module.paths; mod._compile(built.outputFiles[0].text, mod.id);
  const app = express();
  app.set('trust proxy', 2);
  app.use(mod.exports.clientIpMiddleware);
  app.get('/probe', rateLimit({ windowMs: 60000, limit: 2, standardHeaders: false, legacyHeaders: false }),
    (req, res) => res.json({ ip: req.ip }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/probe';
  const probe = headers => fetch(base, { headers }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  try {
    const first = await probe({ 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 104.23.160.1' });
    assert.equal(first.body.ip, '8.8.8.8');
    await probe({ 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '2.2.2.2, 8.8.8.8, 104.23.160.2' });
    const third = await probe({ 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '3.3.3.3, 8.8.8.8, 104.23.160.3' });
    assert.equal(third.status, 429, 'edge rotation/forged XFF does not reset the bucket');
    const other = await probe({ 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '9.9.9.9, 104.23.160.1' });
    assert.equal(other.status, 200, 'another visitor behind the same edge is not throttled');
    assert.equal(other.body.ip, '9.9.9.9');
    console.log('PASS client IP: rate limits key on the visitor, not the Cloudflare edge');
  } finally { await new Promise(resolve => server.close(resolve)); }
}
main().then(clientIpRateLimit).catch(error => { console.error(error); process.exitCode = 1; });
