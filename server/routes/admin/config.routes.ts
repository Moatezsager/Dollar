import express from 'express';
import { appConfig, getAdminSafeConfig, updateAppConfig, saveConfigToSupabase } from '../../config';
import { serverStartTime } from '../../state';
import { AppConfig, DeviceLogEntry, Rates } from '../../types';
import { facebookBroadcastStatus, telegramBroadcastStatus } from '../../services/social.service';
import { getPublicApiConfig } from '../../middleware/security';
import { PUBLIC_API_BOUNDS } from '../../../shared/developerApi';


export interface AdminConfigDeps {
  apiStats: any;
  publicApiLimiter?: any;
  getPublicApiLimiter?: () => any;
  getUserLogs: () => DeviceLogEntry[];
  clearUserLogs: () => void;
  broadcastRatesUpdate: (rates: Rates) => void;
  broadcastConfigUpdate: () => void;
  broadcastUserLogs: () => void;
}

export function createAdminConfigRouter(deps: AdminConfigDeps): express.Router {
  const router = express.Router();

  // API Stats & Config
  router.get('/api-stats', (req: express.Request, res: express.Response) => {
    res.set('Cache-Control', 'no-store').json({ ...deps.apiStats, config: getPublicApiConfig(), since: serverStartTime.toISOString(), premiumConfigured: !!process.env.PREMIUM_API_KEY });
  });

  router.post('/api-config', async (req: express.Request, res: express.Response) => {
    try {
      const newConfig = req.body;
      const allowed = ['enabled', 'rateLimitWindowMs', 'rateLimitMaxRequests'];
      if (!newConfig || typeof newConfig !== 'object' || Array.isArray(newConfig) ||
          Object.keys(newConfig).some(key => !allowed.includes(key)) || typeof newConfig.enabled !== 'boolean' ||
          !Number.isInteger(newConfig.rateLimitWindowMs) || newConfig.rateLimitWindowMs < PUBLIC_API_BOUNDS.minWindow || newConfig.rateLimitWindowMs > PUBLIC_API_BOUNDS.maxWindow ||
          !Number.isInteger(newConfig.rateLimitMaxRequests) || newConfig.rateLimitMaxRequests < PUBLIC_API_BOUNDS.minRequests || newConfig.rateLimitMaxRequests > PUBLIC_API_BOUNDS.maxRequests) {
        return res.status(400).json({ success: false, error: 'إعدادات غير صالحة: المدة من دقيقة إلى 60 دقيقة، والطلبات من 1 إلى 5.' });
      }
      appConfig.apiConfig = {
        ...appConfig.apiConfig,
        ...newConfig,
      };
      
      const persisted = await saveConfigToSupabase(appConfig);
      res.json({ success: true, persisted, config: getPublicApiConfig() });
    } catch (err) {
      console.error("Error updating API config:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: "Failed to update API config" });
      }
    }
  });

  // App Config
  router.get('/config', (req: express.Request, res: express.Response) => {
    res.json({ ...getAdminSafeConfig(), serverStartTime: serverStartTime.toISOString(), facebookBroadcastStatus, telegramBroadcastStatus });
  });

  router.post('/config', async (req: express.Request, res: express.Response) => {
    try {
      const newConfig = req.body as AppConfig;
      if (!newConfig.channels || !newConfig.terms) {
        return res.status(400).json({ success: false, message: "بيانات غير صالحة" });
      }
      updateAppConfig(newConfig);
      const saved = await saveConfigToSupabase(appConfig);

      // Note: Re-fetching rates from Telegram after config save is now handled by the Worker Server.
      deps.broadcastConfigUpdate();
      res.json({
        success: true,
        message: saved ? "تم حفظ الإعدادات بنجاح" : "تم حفظ الإعدادات وتطبيقها بنجاح (وضع الذاكرة المؤقتة)",
        config: getAdminSafeConfig(),
      });
    } catch (err) {
      console.error("Error saving config:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "حدث خطأ أثناء الحفظ" });
      }
    }
  });


  // User tracking
  router.get('/tracking/logs', (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    // Stable contract: one merged record per deviceId; ISO timestamps plus
    // epoch-millisecond twins (*At) for numeric parsers. See DeviceLogEntry.
    const epoch = (value?: string) => {
      const parsed = Date.parse(value || '');
      return Number.isFinite(parsed) ? parsed : null;
    };
    const logs = deps.getUserLogs().map(log => ({
      ...log,
      firstVisitAt: epoch(log.firstVisit),
      lastVisitAt: epoch(log.lastVisit),
      lastActiveAt: epoch(log.last_active),
      timestampAt: epoch(log.timestamp)
    }));
    res.json({ success: true, logs, capturedAt: new Date().toISOString(), trackingEnabled: appConfig.enableUserTracking,
      // Honest scope for every counter in these records: an in-memory
      // snapshot since process start (offline records capped at 200 and
      // dropped after 24h), one record per stored browser identity.
      serverStartTime: serverStartTime.toISOString(),
      scope: 'memory-since-restart',
      definitions: {
        visits: 'جلسات: أول ظهور في هذه الذاكرة أو عودة بعد 30 دقيقة دون اتصال',
        connections: 'اتصالات Socket شاملة التبويبات وإعادة الاتصال التلقائية',
        pageViews: 'مشاهدات صفحات بحد أقصى واحدة لكل صفحة كل 30 ثانية',
        firstVisit: 'أول ظهور في ذاكرة الخادم الحالية، ليس أول زيارة في التاريخ',
        isOnline: 'يوجد اتصال Socket حي الآن؛ الانقطاع المفاجئ قد يظهر متصلاً حتى مهلة النبض',
        location: 'دولة الشبكة التقريبية من عنوان IP، ليست مدينة الزائر ولا GPS'
      } });
  });

  router.post('/tracking/toggle', async (req: express.Request, res: express.Response) => {
    appConfig.enableUserTracking = !appConfig.enableUserTracking;
    await saveConfigToSupabase(appConfig);
    deps.broadcastConfigUpdate();
    res.json({ success: true, enabled: appConfig.enableUserTracking });
  });

  router.post('/tracking/clear', (req: express.Request, res: express.Response) => {
    deps.clearUserLogs();
    deps.broadcastUserLogs();
    res.json({ success: true, message: "تم مسح سجل المتصلين بنجاح" });
  });

  return router;
}

export default createAdminConfigRouter;
