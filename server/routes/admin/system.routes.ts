import express from 'express';
import { readWeeklyHarvest } from '../../services/weekly-harvest.service';
import { renderWeeklyHarvestImage } from '../../services/weekly-harvest-image.service';
import { applyHarvestEdits, harvestSocialCaption } from '../../../shared/weeklyHarvest';
import crypto from 'node:crypto';
import { analyticsWindow, readAnalytics, tripoliDaySqlRange } from '../../services/analytics.service';
import { analyticsWriteHealth } from '../../services/analytics-tracking';
import { db, supabase, supabaseAnonKey } from '../../db';
import { appConfig } from '../../config';
import { rates, serverStartTime } from '../../state';
import { DeviceLogEntry } from '../../types';

// Note: activeClient (GramJS) and whatsappManager are managed by the Worker Server.
// Note: lastSuccessfulScrape, channelStatusTracker, lastSuccessfulFetchTime are Worker-side metrics.



export interface AdminSystemDeps {
  io?: any;
  getOnlineUsers: () => number;
  apiStats: any;
  getUserLogs: () => DeviceLogEntry[];
}

export function createAdminSystemRouter(deps: AdminSystemDeps): express.Router {
  const router = express.Router();
  let databaseSnapshot: any = null;
  let databaseCheckedAt = 0;
  let databaseRequest: Promise<any> | null = null;

  // Share expensive counts between dashboard/report requests for one minute.
  const readDatabaseSnapshot = async () => {
    if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) return null;
    if (databaseSnapshot && Date.now() - databaseCheckedAt < 60000) return databaseSnapshot;
    if (databaseRequest) return databaseRequest;
    const started = Date.now();
    const todayStart = analyticsWindow(1, started).start;
    // Durable counts live in Supabase. Reading installs/push/messages from
    // local SQLite alone made every total collapse towards zero after each
    // Render restart/deploy wiped the ephemeral filesystem, even though
    // the cloud copy was intact. One cached snapshot serves stats+report.
    databaseRequest = Promise.all([
      supabase.from('parallel_rates').select('*', { count: 'exact', head: true }),
      supabase.from('official_rates').select('*', { count: 'exact', head: true }),
      supabase.from('error_logs').select('*', { count: 'exact', head: true }),
      supabase.from('price_changes_log').select('*', { count: 'exact', head: true }),
      supabase.from('telegram_visits').select('visits_count, last_entry_at').eq('id', 0).maybeSingle(),
      supabase.from('installs').select('*', { count: 'exact', head: true }),
      supabase.from('installs').select('*', { count: 'exact', head: true })
        .gte('created_at', new Date(todayStart).toISOString()).lt('created_at', new Date(todayStart + 86400000).toISOString()),
      supabase.from('push_subscriptions').select('*', { count: 'exact', head: true }),
      supabase.from('visitor_messages').select('*', { count: 'exact', head: true })
    ]).then(([parallel, official, logs, changes, visits, installs, installsToday, pushSubs, messages]) => {
      const queryMs = Date.now() - started;
      databaseSnapshot = {
        connected: ![parallel, official, logs, changes].some(result => result.error),
        parallelRatesCount: parallel.error ? null : parallel.count,
        officialRatesCount: official.error ? null : official.count,
        errorLogsCount: logs.error ? null : logs.count,
        priceChangesCount: changes.error ? null : changes.count,
        telegramVisits: visits.data?.visits_count,
        installsTotal: installs.error ? null : installs.count,
        installsToday: installsToday.error ? null : installsToday.count,
        pushSubscriptionsCount: pushSubs.error ? null : pushSubs.count,
        visitorMessagesCount: messages.error ? null : messages.count,
        // Duration of this snapshot's parallel count queries, not a ping.
        databaseQueryMs: queryMs,
        ping_ms: queryMs
      };
      databaseCheckedAt = Date.now();
      return databaseSnapshot;
    }).finally(() => { databaseRequest = null; });
    return databaseRequest;
  };

  // Recorded install events: durable Supabase count when available, local
  // SQLite only as a labelled fallback. Retention deletes events older
  // than 365 days, so "total" is the retained window, not all-time, and
  // uninstalls are unknowable — this is never "currently installed".
  const readInstalls = (database: any) => {
    if (typeof database?.installsTotal === 'number' && typeof database?.installsToday === 'number') {
      return { total: database.installsTotal, today: database.installsToday, source: 'supabase', retentionDays: 365 };
    }
    let total = 0, today = 0;
    try {
      const range = tripoliDaySqlRange(Date.now());
      total = (db.prepare('SELECT COUNT(*) as count FROM installs').get() as { count: number })?.count || 0;
      today = (db.prepare('SELECT COUNT(*) as count FROM installs WHERE created_at >= ? AND created_at < ?')
        .get(range.from, range.to) as { count: number })?.count || 0;
    } catch (err) { console.error("Error fetching install stats:", err); }
    return { total, today, source: 'local-since-restart', retentionDays: 365 };
  };

  // Diagnostics
  router.get('/diagnostics', async (req: express.Request, res: express.Response) => {
    try {
      let dbStatus = false;
      try {
        if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
          const { error } = await supabase.from('parallel_rates').select('id').limit(1);
          dbStatus = !error;
        } else {
          dbStatus = !!db.prepare('SELECT 1').get();
        }
      } catch (dbErr) {
        dbStatus = false;
      }

      const telegramConfigured = !!(appConfig.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN);
      
      let regexStatus = true;
      try {
        appConfig.terms.forEach(t => new RegExp(t.regex, 'i'));
      } catch (e) {
        regexStatus = false;
      }

      const allGood = dbStatus && regexStatus;
      
      res.json({
        success: true,
        status: allGood ? 'ok' : 'error',
        db: dbStatus ? 'ok' : 'error',
        telegram: telegramConfigured ? 'configured' : 'unconfigured',
        regex: regexStatus ? 'ok' : 'error'
      });
    } catch (e) {
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: String(e) });
      }
    }
  });

  // RAM cleanup
  router.post('/clear-ram', (req: express.Request, res: express.Response) => {
    try {
      if ((global as any).gc) {
        (global as any).gc();
        res.json({ success: true, message: "تم تنظيف الذاكرة العشوائية (RAM) بنجاح ✅" });
      } else {
        res.json({ success: true, message: "تم تنظيف الكاش الداخلي بنجاح ✅ (GC غير مفعل)" });
      }
    } catch (e) {
      res.json({ success: true, message: "تم تنظيف الكاش الداخلي بنجاح ✅" });
    }
  });

  router.get('/analytics', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const days = req.query.days === undefined ? 7 : Number(req.query.days);
    if (![1, 7, 30].includes(days)) return res.status(400).json({ success: false });
    try { res.json({ ...await readAnalytics(days), trackingEnabled: appConfig.enableUserTracking !== false, writeHealth: analyticsWriteHealth }); }
    catch { res.status(503).json({ success: false }); }
  });

  // Stats
  router.get('/stats', async (req: express.Request, res: express.Response) => {
    try {
      const lastRateUpdate = Number.isFinite(Date.parse(rates.lastUpdated)) ? rates.lastUpdated : null;
      const minutesSinceLastScrape = lastRateUpdate
        ? Math.max(0, Math.floor((Date.now() - Date.parse(lastRateUpdate)) / 60000)) : null;
      const today = tripoliDaySqlRange(Date.now());
      let totalTelegramVisits = 0;
      let telegramVisitsToday = 0;
      try {
        const tgRes = db.prepare('SELECT count FROM telegram_counter WHERE id = 1').get() as {count: number} | undefined;
        if (tgRes && typeof tgRes.count === 'number') totalTelegramVisits = tgRes.count;
        const tgTodayRes = db.prepare('SELECT COUNT(*) as count FROM telegram_visits WHERE is_bot = 0 AND created_at >= ? AND created_at < ?').get(today.from, today.to) as {count: number} | undefined;
        if (tgTodayRes && typeof tgTodayRes.count === 'number') telegramVisitsToday = tgTodayRes.count;
      } catch (err) {
        console.error("Error fetching local telegram stats:", err);
      }

      const database = await readDatabaseSnapshot();
      const dbStats = database || {
        parallelRatesCount: null, officialRatesCount: null,
        errorLogsCount: null, priceChangesCount: null
      };
      // Best durable estimate: the cloud counter can lag the local one
      // when a sync failed, and the local one resets on restart, so the
      // total is the larger of the two rather than whichever answered.
      if (typeof database?.telegramVisits === 'number') {
        totalTelegramVisits = Math.max(totalTelegramVisits, database.telegramVisits);
      }

      const memory = process.memoryUsage();
      res.json({
        // Live socket connections (tabs/reconnects included), not people.
        onlineUsers: deps.getOnlineUsers(),
        onlineSockets: deps.getOnlineUsers(),
        lastSuccessfulScrape: lastRateUpdate,
        lastRateUpdate,
        dbConnected: database?.connected ?? null,
        scope: 'web',
        minutesSinceLastScrape,
        isStale: minutesSinceLastScrape === null ? null : minutesSinceLastScrape > 30,
        channelsCount: appConfig.channels?.length || 0,
        termsCount: appConfig.terms?.length || 0,
        serverStartTime: serverStartTime.toISOString(),
        memoryUsage: {
          rss: memory.rss,
          heapUsed: memory.heapUsed,
          heapTotal: memory.heapTotal
        },
        installs: readInstalls(database),
        telegramVisits: {
          total: totalTelegramVisits,
          // No durable per-day source exists (cloud keeps one aggregate
          // row), so "today" is local rows since this process started and
          // is labelled as such instead of posing as a full day.
          today: telegramVisitsToday,
          todaySource: 'local-since-restart',
          todaySince: serverStartTime.toISOString(),
          definition: 'زيارات صفحة التحويل إلى تلغرام، بحد أقصى زيارة واحدة لكل عنوان شبكة كل 5 دقائق، دون الروبوتات المعروفة'
        },
        dbStats: {
          parallelRatesCount: dbStats.parallelRatesCount,
          officialRatesCount: dbStats.officialRatesCount,
          errorLogsCount: dbStats.errorLogsCount,
          priceChangesCount: dbStats.priceChangesCount
        },
        database: dbStats,
        channels: {}
      });
    } catch (err) {
      console.error("Error generating admin stats:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "فشل توليد الإحصائيات" });
      }
    }
  });

  // Telegram Visits Detailed
  router.get('/telegram-visits', async (req: express.Request, res: express.Response) => {
    try {
      let count = 0;
      let lastEntryAt: string | null = null;
      let record: any = null;

      if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
        try {
          const { data: tgRow } = await supabase.from('telegram_visits').select('*').eq('id', 0).maybeSingle();
          if (tgRow) {
            record = tgRow;
            if (typeof tgRow.visits_count === 'number') {
              count = tgRow.visits_count;
            }
            lastEntryAt = tgRow.last_entry_at || tgRow.updated_at || null;
          }
        } catch (e) {}
      }

      // Durable total vs local counter: take the larger (either can lag
      // or reset), never whichever happened to answer first.
      try {
        const row = db.prepare('SELECT count FROM telegram_counter WHERE id = 1').get() as {count: number} | undefined;
        if (row && typeof row.count === 'number') count = Math.max(count, row.count);
      } catch {}

      let recent: any[] = [];
      let localWindow = { total_all: 0, total_human: 0, total_bots: 0 };
      try {
        const localSummary = db.prepare(`
          SELECT
            COUNT(*) as total_all,
            SUM(CASE WHEN is_bot = 0 THEN 1 ELSE 0 END) as total_human,
            SUM(CASE WHEN is_bot = 1 THEN 1 ELSE 0 END) as total_bots
          FROM telegram_visits
        `).get() as any;
        if (localSummary) localWindow = {
          total_all: localSummary.total_all || 0,
          total_human: localSummary.total_human || 0,
          total_bots: localSummary.total_bots || 0
        };

        recent = db.prepare(`
          SELECT * FROM telegram_visits 
          ORDER BY created_at DESC 
          LIMIT 50
        `).all();
      } catch (visitErr) {}

      // Bots are never written to the durable counter, so the only honest
      // totals are: durable human visits (count) and the local window
      // breakdown (rows since restart, 90-day local retention). The old
      // summary mixed both scopes into numbers that did not add up.
      const summary = {
        total_human: count,
        total_bots: localWindow.total_bots,
        total_all: count + localWindow.total_bots,
        local_window: { ...localWindow, source: 'local-since-restart', retentionDays: 90 }
      };
      res.json({ success: true, count, last_entry_at: lastEntryAt, record, summary, recent,
        recentSource: 'local-since-restart' });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  // System Report
  router.get('/system-report', async (req: express.Request, res: express.Response) => {
    try {
      const lastRateUpdate = Number.isFinite(Date.parse(rates.lastUpdated)) ? rates.lastUpdated : null;
      const minutesSinceLastScrape = lastRateUpdate
        ? Math.max(0, Math.floor((Date.now() - Date.parse(lastRateUpdate)) / 60000)) : null;
      
      let recentErrors: any[] = [];
      const database = await readDatabaseSnapshot();
      const dbStats = database ? {
        parallel_rates: database.parallelRatesCount,
        official_rates: database.officialRatesCount,
        error_logs_count: database.errorLogsCount,
        price_changes_count: database.priceChangesCount,
        database_query_ms: database.databaseQueryMs,
        ping_ms: database.ping_ms
      } : null;
      if (supabase && database?.connected) {
        const { data } = await supabase.from('error_logs').select('*')
          .order('created_at', { ascending: false }).limit(20);
        recentErrors = data || [];
      }
      const telegramChannels = (appConfig.channels || []).map(ch => ({
        id: `@${ch.replace('@', '').trim()}`, name: ch.replace('@', '').trim(),
        platform: 'telegram' as const, type: 'channel', status: 'unknown',
        last_post_time: null, messages_processed: null,
        last_scrape_attempt: null, is_readable: null
      }));
      const whatsappChats: any[] = [];

      // SQLite metrics
      let sqliteSizeKb = 0;
      let pushSubsCount = 0;
      let totalMessagesDb = 0;
      let sqliteConnected = false;
      try {
        const fs = await import('fs');
        if (fs.existsSync('messages.db')) {
          sqliteSizeKb = Math.round(fs.statSync('messages.db').size / 1024);
        }
        const pushRes = db.prepare('SELECT COUNT(*) as count FROM push_subscriptions').get() as any;
        if (pushRes) pushSubsCount = pushRes.count || 0;
        const msgRes = db.prepare('SELECT COUNT(*) as count FROM messages').get() as any;
        if (msgRes) totalMessagesDb = msgRes.count || 0;
        sqliteConnected = true;
      } catch (dbE) {}

      const uptimeSec = Math.floor(process.uptime());
      const uptimeDays = Math.floor(uptimeSec / 86400);
      const uptimeHours = Math.floor((uptimeSec % 86400) / 3600);
      const uptimeMins = Math.floor((uptimeSec % 3600) / 60);
      const uptimeFormatted = `${uptimeDays > 0 ? uptimeDays + ' يوم و ' : ''}${uptimeHours} ساعة و ${uptimeMins} دقيقة`;

      const memory = process.memoryUsage();
      const heapUsedMb = Math.round(memory.heapUsed / 1024 / 1024);
      const heapTotalMb = Math.round(memory.heapTotal / 1024 / 1024);
      const rssMb = Math.round(memory.rss / 1024 / 1024);
      const heapUsagePct = heapTotalMb > 0 ? Math.round((heapUsedMb / heapTotalMb) * 100) : 0;

      const report = {
        generated_at: new Date().toISOString(),
        scope: 'web',
        worker_metrics_available: false,
        overall_health: {
          score: null,
          status: database?.connected === false ? 'warning' : 'unverified',
          status_arabic: database?.connected === false ? 'تعذر قراءة قاعدة البيانات' : 'تقرير Web فقط'
        },
        system_health: {
          uptime_formatted: uptimeFormatted,
          uptime_hours: (process.uptime() / 3600).toFixed(2),
          server_start_time: serverStartTime.toISOString(),
          memory_mb: {
            rss: rssMb,
            heap_total: heapTotalMb,
            heap_used: heapUsedMb,
            heap_usage_percent: heapUsagePct
          },
          node_version: process.version,
          platform: process.platform,
          architecture: process.arch
        },
        sources_directory: {
          summary: {
            total_reachable_sources: telegramChannels.length + whatsappChats.length,
            telegram_channels_count: telegramChannels.length,
            whatsapp_chats_count: whatsappChats.length,
            active_telegram_count: null,
            active_whatsapp_count: null
          },
          telegram_channels: telegramChannels,
          whatsapp_chats: whatsappChats.map(w => ({
            id: w.id,
            name: w.name,
            platform: 'whatsapp' as const,
            type: w.type,
            messages_count: w.messagesCount,
            last_message_time: w.lastMessageTime,
            last_snippet: w.lastSnippet,
            is_readable: w.isReadable,
            participants_count: w.participantsCount
          }))
        },
        database_status: {
          sqlite: {
            connected: sqliteConnected,
            file_size_kb: sqliteSizeKb,
            journal_mode: 'WAL',
            // Durable cloud counts when available; local SQLite resets
            // on every Render restart and understated both readings.
            push_subscriptions_count: typeof database?.pushSubscriptionsCount === 'number' ? database.pushSubscriptionsCount : pushSubsCount,
            push_subscriptions_source: typeof database?.pushSubscriptionsCount === 'number' ? 'supabase' : 'local-since-restart',
            visitor_messages_count: typeof database?.visitorMessagesCount === 'number' ? database.visitorMessagesCount : totalMessagesDb,
            visitor_messages_source: typeof database?.visitorMessagesCount === 'number' ? 'supabase' : 'local-since-restart'
          },
          supabase: {
            connected: database?.connected ?? null,
            stats: dbStats
          }
        },
        scraper_status: {
          last_successful_scrape: lastRateUpdate,
          owner: 'worker',
          minutes_since_last_scrape: minutesSinceLastScrape,
          is_stale: minutesSinceLastScrape === null ? null : minutesSinceLastScrape > 30,
          channels_count: appConfig.channels.length,
          terms_count: appConfig.terms.length
        },
        central_bank_status: {
          last_official_fetch_date: rates.lastChanged?.official?.USD || null,
          last_successful_fetch_time: null,
          usd_official: rates.official.USD || null,
          eur_official: rates.official.EUR || null,
          gbp_official: rates.official.GBP || null,
          is_synced: !!rates.official.USD
        },
        telegram_status: {
          is_authenticated: null,
          owner: 'worker',
          bot_configured: !!(appConfig.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN)
        },
        whatsapp_status: {
          status: 'unknown',
          owner: 'worker',
          phone: null,
          user: null,
          messages_count: null,
          rates_extracted: null,
          active_chats: null
        },
        ai_engine: {
          configured: !!process.env.GEMINI_API_KEY,
          model: 'gemini-flash-latest',
          status: process.env.GEMINI_API_KEY ? 'active' : 'unconfigured'
        },
        network_stats: {
          public_api_requests: deps.apiStats.public.totalRequests,
          premium_api_requests: deps.apiStats.premium.totalRequests,
          banned_ips_count: deps.apiStats.bannedIPsCount,
          // Same live-socket reading as stats/online_count, from one
          // source, instead of a second engine counter that disagreed
          // during handshakes.
          active_websocket_connections: deps.getOnlineUsers(),
          // In-memory device records (cap 200 offline, 24h, lost on
          // restart) — not unique visitors in any durable sense.
          unique_visitors_tracked: deps.getUserLogs().length,
          tracked_device_records: deps.getUserLogs().length,
          tracked_device_records_scope: 'memory-since-restart'
        },
        installs: readInstalls(database),
        recent_errors: recentErrors
      };

      res.json(report);
    } catch (e: any) {
      console.error("System report generation failed:", e);
      res.status(500).json({ error: "Failed to generate system report", details: e.message });
    }
  });

  // Full-design harvest PNG rendered server-side (the canonical 1800px sheet),
  // from a fresh read plus validated admin draft edits. Bounded cache by
  // content hash so preview/download/send of the same draft render once.
  const harvestImages = new Map<string, { expiresAt: number; image: Buffer; caption: string }>();
  router.post('/weekly-harvest/image', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = applyHarvestEdits(await readWeeklyHarvest(), req.body || {});
      const key = crypto.createHash('sha256').update(JSON.stringify([report.title, report.dateRange, report.notes, report.items])).digest('hex');
      let cached = harvestImages.get(key);
      if (!cached || cached.expiresAt < Date.now()) {
        const image = await renderWeeklyHarvestImage(report);
        if (image.length > 5 * 1024 * 1024) throw new Error('الصورة أكبر من 5 ميجابايت. قلل الأصناف أو طول النص.');
        cached = { expiresAt: Date.now() + 10 * 60 * 1000, image, caption: harvestSocialCaption(report) };
        harvestImages.set(key, cached);
        while (harvestImages.size > 4) harvestImages.delete(harvestImages.keys().next().value!);
      }
      if (res.headersSent || res.destroyed) return;
      res.json({ success: true, ...report, caption: cached.caption,
        imageBase64: `data:image/png;base64,${cached.image.toString('base64')}` });
    } catch (error: any) {
      if (res.headersSent || res.destroyed) return;
      res.status(503).json({ success: false, error: error.message || 'تعذر إعداد صورة الحصاد.' });
    }
  });
  router.get('/weekly-harvest/data', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await readWeeklyHarvest();
      if (res.headersSent || res.destroyed) return;
      res.json({ success: true, ...report });
    } catch (error: any) {
      if (res.headersSent || res.destroyed) return;
      res.status(503).json({ success: false, error: error.message || 'تعذر إعداد الحصاد الأسبوعي.' });
    }
  });
  return router;
}

export default createAdminSystemRouter;
