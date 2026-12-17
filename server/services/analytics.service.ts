import { db, supabase } from '../db';

const DAY = 86400000;
const OFFSET = 2 * 3600000;
const LIMIT = 10000;
const columns = 'id,visitor_id,session_id,page_path,referrer,device_type,browser_name,os_name,created_at';
const dayKey = (time: number) => new Date(time + OFFSET).toISOString().slice(0, 10);
const timestamp = (value: string) => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(' ', 'T') + 'Z' : value);

export function analyticsWindow(days: number, now: number) {
  const start = Date.parse(dayKey(now) + 'T00:00:00+02:00') - (days - 1) * DAY;
  return { start, previousStart: start - days * DAY, previousEnd: now - days * DAY };
}

/**
 * SQLite `created_at` bounds for the current Africa/Tripoli day. Comparing
 * a Tripoli date string with LIKE against UTC timestamps shifted "today"
 * by two hours (00:00-02:00 Tripoli counted as yesterday and vice versa).
 */
export function tripoliDaySqlRange(now: number) {
  const { start } = analyticsWindow(1, now);
  const sql = (time: number) => new Date(time).toISOString().replace('T', ' ').slice(0, 19);
  return { from: sql(start), to: sql(start + DAY) };
}

export function summarizeAnalytics(rows: any[], days: number, now: number, comparable: boolean) {
  const { start, previousStart, previousEnd } = analyticsWindow(days, now);
  const trend = Array.from({ length: days }, (_, i) => ({ date: dayKey(start + i * DAY), pageviews: 0, ids: new Set<string>() }));
  const visitors = new Map<string, Set<string>>();
  const previousVisitors = new Set<string>();
  const deviceTypes: Record<string, number> = {}, browsers: Record<string, number> = {}, os: Record<string, number> = {};
  const pages: Record<string, number> = {}, sources: Record<string, number> = {};
  const entryPages: Record<string, number> = {};
  const items: Record<string, number> = {}, actions: Record<string, number> = {};
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, pageviews: 0, ids: new Set<string>() }));
  const weekdays = Array.from({ length: 7 }, (_, day) => ({ day, pageviews: 0, ids: new Set<string>() }));
  // Session detail from pageviews only: first/last view and view count.
  // Interactions never inflate pageviews, sessions or distributions.
  const sessionDetail = new Map<string, { first: number; last: number; views: number; entry: string }>();
  let totalPageviews = 0, previousPageviews = 0, interactionTotal = 0;
  const count = (map: Record<string, number>, key: string) => {
    const label = !key || key === 'Unknown' ? 'غير معروف' : key;
    map[label] = (map[label] || 0) + 1;
  };
  // Rows arrive newest-first; entry page needs chronological order.
  const chronological = [...rows].sort((a, b) => timestamp(String(a.created_at)) - timestamp(String(b.created_at)));
  for (const row of chronological) {
    const time = timestamp(String(row.created_at));
    if (!Number.isFinite(time) || time > now || time < previousStart || !row.visitor_id || row.device_type === 'Bot') continue;
    const path = String(row.page_path || '/').split(/[?#]/)[0].slice(0, 100);
    const isInteraction = path.startsWith('/event/');
    if (time < start) {
      if (!isInteraction && time <= previousEnd) { previousPageviews++; previousVisitors.add(row.visitor_id); }
      continue;
    }
    if (isInteraction) {
      const name = path.slice('/event/'.length);
      interactionTotal++;
      if (name.startsWith('item_view:')) count(items, name.slice('item_view:'.length));
      else count(actions, name);
      continue;
    }
    totalPageviews++;
    const entry = trend[Math.floor((time - start) / DAY)];
    entry.pageviews++; entry.ids.add(row.visitor_id);
    if (!visitors.has(row.visitor_id)) visitors.set(row.visitor_id, new Set());
    visitors.get(row.visitor_id)!.add(entry.date);
    const tripoli = new Date(time + OFFSET);
    const hourEntry = hourly[tripoli.getUTCHours()];
    hourEntry.pageviews++; hourEntry.ids.add(row.visitor_id);
    const weekdayEntry = weekdays[tripoli.getUTCDay()];
    weekdayEntry.pageviews++; weekdayEntry.ids.add(row.visitor_id);
    if (row.session_id) {
      const key = `${row.visitor_id}:${row.session_id}`;
      const detail = sessionDetail.get(key);
      if (!detail) { sessionDetail.set(key, { first: time, last: time, views: 1, entry: path }); count(entryPages, path); }
      else { detail.last = Math.max(detail.last, time); detail.views++; }
    }
    count(deviceTypes, row.device_type); count(browsers, row.browser_name); count(os, row.os_name);
    count(pages, path);
    let source = 'مباشر / غير معروف';
    try { const url = new URL(row.referrer); if (['https:', 'http:'].includes(url.protocol)) source = url.hostname; } catch {}
    count(sources, source);
  }
  const growth = (current: number, previous: number) => comparable && previous > 0 ? Math.round((current - previous) / previous * 1000) / 10 : null;
  const sessionCount = sessionDetail.size;
  const durations = [...sessionDetail.values()].filter(d => d.views > 1)
    .map(d => (d.last - d.first) / 60000).sort((a, b) => a - b);
  const median = durations.length
    ? Math.round((durations.length % 2 ? durations[(durations.length - 1) / 2]
      : (durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2) * 10) / 10
    : null;
  const peak = (entries: { pageviews: number }[]) => {
    let best = -1, bestViews = 0;
    entries.forEach((e, i) => { if (e.pageviews > bestViews) { bestViews = e.pageviews; best = i; } });
    return bestViews > 0 ? best : null;
  };
  return {
    summary: { totalPageviews, totalVisitors: visitors.size, sessions: sessionCount,
      returningVisitors: [...visitors.values()].filter(daysSeen => daysSeen.size > 1).length,
      // Not seen in the previous same-length window; a browser identity
      // older than that window still reads as new, so never "first ever".
      newVisitors: comparable ? [...visitors.keys()].filter(id => !previousVisitors.has(id)).length : null,
      avgPagesPerSession: sessionCount ? Math.round(totalPageviews / sessionCount * 100) / 100 : null,
      singlePageSessionPct: sessionCount
        ? Math.round([...sessionDetail.values()].filter(d => d.views === 1).length / sessionCount * 1000) / 10 : null,
      medianSessionMinutes: median,
      peakHour: peak(hourly), peakWeekday: peak(weekdays),
      pageviewGrowth: growth(totalPageviews, previousPageviews), visitorGrowth: growth(visitors.size, previousVisitors.size) },
    previous: comparable ? { pageviews: previousPageviews, visitors: previousVisitors.size } : null,
    trend: trend.map(({ date, pageviews, ids }) => ({ date, pageviews, visitors: ids.size })),
    hourly: hourly.map(({ hour, pageviews, ids }) => ({ hour, pageviews, visitors: ids.size })),
    weekdays: weekdays.map(({ day, pageviews, ids }) => ({ day, pageviews, visitors: ids.size })),
    entryPages,
    interactions: { total: interactionTotal, items, actions },
    deviceTypes, browsers, os, pages, sources,
    definitions: {
      totalPageviews: 'مشاهدات أقسام وصفحات مسجلة، بحد أقصى مشاهدة واحدة لكل قسم وجلسة كل 30 ثانية؛ التفاعلات لا تدخل فيها، ولا تشمل DNT/GPC والروبوتات المعروفة',
      totalVisitors: 'هويات متصفح مميزة مسجلة، ليست أشخاصاً: مسح التخزين أو متصفح آخر يصنع هوية جديدة، والجهاز المشترك هوية واحدة',
      sessions: 'جلسات متصفح تنتهي بعد 30 دقيقة خمول',
      returningVisitors: 'هويات ظهرت في أكثر من يوم واحد (بتوقيت طرابلس) داخل الفترة',
      newVisitors: 'هويات لم تظهر في الفترة السابقة المماثلة؛ ليست بالضرورة زيارة أولى في التاريخ',
      avgPagesPerSession: 'مشاهدات الأقسام مقسومة على الجلسات',
      singlePageSessionPct: 'نسبة الجلسات التي شاهدت قسماً واحداً فقط',
      medianSessionMinutes: 'المدة الوسيطة بين أول وآخر مشاهدة في الجلسات متعددة المشاهدات؛ تقلل من مدة القراءة الفعلية لأن آخر صفحة لا وقت لها',
      peak: 'ساعة ويوم الذروة بأكثر مشاهدات، بتوقيت طرابلس',
      entryPages: 'أول قسم شاهدته كل جلسة',
      interactions: 'فتح تفاصيل صنف وبحث ومشاركة واستعمال محول ونقر روابط، بحد مرة لكل جلسة وحدث كل 30 ثانية؛ منفصلة عن مشاهدات الصفحات',
      distributions: 'توزيعات الأجهزة والمتصفحات والأنظمة والأقسام والمصادر موزونة بالمشاهدات لا بالزوار',
      growth: 'مقارنة بالفترة السابقة بنفس الجزء المنقضي من اليوم؛ null عند عدم اكتمال المقارنة'
    }
  };
}

// shortcut: reports cap raw rows at 10,000; use database aggregates when real traffic reaches this cap.
const cache = new Map<number, { until: number; value: any }>();
const pending = new Map<number, Promise<any>>();
export function readAnalytics(days: number): Promise<any> {
  const cached = cache.get(days);
  if (cached && cached.until > Date.now()) return Promise.resolve(cached.value);
  if (pending.has(days)) return pending.get(days)!;
  const request = (async () => {
    const now = Date.now();
    const { previousStart } = analyticsWindow(days, now);
    let rows: any[] = [], source = 'supabase', truncated = false;
    try {
      if (!supabase) throw new Error('unavailable');
      const signal = AbortSignal.timeout(10000);
      for (let offset = 0; offset <= LIMIT; offset += 1000) {
        const { data, error } = await supabase.from('analytics_events').select(columns)
          .gte('created_at', new Date(previousStart).toISOString()).lte('created_at', new Date(now).toISOString())
          .order('created_at', { ascending: false }).order('id', { ascending: false })
          .range(offset, offset === LIMIT ? offset : offset + 999).abortSignal(signal);
        if (error || !data) throw new Error('read_failed');
        if (offset === LIMIT) { truncated = data.length > 0; break; }
        rows.push(...data);
        if (data.length < 1000) break;
      }
    } catch {
      source = 'local';
      // SQLite defaults are UTC SQL timestamps, not ISO timestamps.
      rows = db.prepare(`SELECT ${columns} FROM analytics_events WHERE created_at >= ? ORDER BY created_at DESC, id DESC LIMIT ?`)
        .all(new Date(previousStart).toISOString().replace('T', ' ').slice(0, 19), LIMIT + 1) as any[];
      truncated = rows.length > LIMIT;
      rows = rows.slice(0, LIMIT);
    }
    const value = { success: true, ...summarizeAnalytics(rows, days, now, source === 'supabase' && !truncated),
      source, truncated, generatedAt: new Date(now).toISOString(), days, timezone: 'Africa/Tripoli' };
    cache.set(days, { until: Math.min(now + 300000, analyticsWindow(1, now).start + DAY), value });
    return value;
  })().finally(() => pending.delete(days));
  pending.set(days, request);
  return request;
}
