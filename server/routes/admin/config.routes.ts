import express from 'express';
import { appConfig, getAdminSafeConfig, updateAppConfig, saveConfigToSupabase } from '../../config';
import { serverStartTime } from '../../state';
import { AppConfig, DeviceLogEntry, Rates } from '../../types';
import { facebookBroadcastStatus, telegramBroadcastStatus } from '../../services/social.service';
import { getPublicApiConfig, banIp, unbanIp, listBans } from '../../middleware/security';
import {
  API_KEY_SCOPES, listApiKeys, createApiKey, revokeApiKey, listApiAlerts,
  updateAlertConfig, acknowledgeAlert, developerApiCounts, premiumConfigured, legacyPremiumKey,
} from '../../services/developer-api.service';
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

// Strict IPv4, permissive IPv6 (hex groups/colons, optional embedded IPv4).
function isIpAddress(ip: string): boolean {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return ip.split('.').every(part => Number(part) <= 255);
  return ip.includes(':') && /^[0-9a-fA-F:.]+$/.test(ip) && ip.split(':').length <= 9 &&
    ip.split(':').every(part => part === '' || /^[0-9a-fA-F]{1,4}$/.test(part) || /^(\d{1,3}\.){3}\d{1,3}$/.test(part));
}

export function createAdminConfigRouter(deps: AdminConfigDeps): express.Router {
  const router = express.Router();

  // API Stats & Config
  router.get('/api-stats', (req: express.Request, res: express.Response) => {
    const counts = developerApiCounts();
    const bannedCount = listBans().length;
    res.set('Cache-Control', 'no-store').json({
      ...deps.apiStats, bannedIPsCount: bannedCount, bannedCount, ...counts,
      config: getPublicApiConfig(), since: serverStartTime.toISOString(),
      premiumConfigured: premiumConfigured(), legacyConfigured: !!legacyPremiumKey(),
      availableScopes: [...API_KEY_SCOPES],
    });
  });

  // Developer-API keys: plaintext is returned once at creation; only its
  // SHA-256 hash is stored (app_config.developerApi). See developer-api.service.
  router.get('/api-keys', (req: express.Request, res: express.Response) => {
    res.set('Cache-Control', 'no-store').json({ success: true, keys: listApiKeys(), availableScopes: [...API_KEY_SCOPES] });
  });

  router.post('/api-keys', async (req: express.Request, res: express.Response) => {
    const result = await createApiKey(req.body);
    res.set('Cache-Control', 'no-store');
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });
    return res.json({ success: true, key: result.key, apiKey: result.apiKey, persisted: result.persisted });
  });

  router.post('/api-keys/:id/revoke', async (req: express.Request, res: express.Response) => {
    const result = await revokeApiKey(String(req.params.id || ''));
    res.set('Cache-Control', 'no-store');
    if (!result.ok) return res.status(result.status).json({ success: false, error: result.error });
    return res.json({ success: true, apiKey: result.apiKey, persisted: result.persisted });
  });

  // Ban registry (scan + manual), in-memory like the ban enforcement itself.
  router.get('/api-bans', (req: express.Request, res: express.Response) => {
    res.set('Cache-Control', 'no-store').json({ success: true, bans: listBans() });
  });

  router.post('/api-bans', (req: express.Request, res: express.Response) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip.trim() : '';
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 200) : 'Manual ban';
    const durationHours = req.body?.durationHours === undefined ? 24 : req.body.durationHours;
    res.set('Cache-Control', 'no-store');
    if (!isIpAddress(ip)) return res.status(400).json({ success: false, error: 'عنوان IP غير صالح.' });
    if (typeof durationHours !== 'number' || !Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24 * 365) {
      return res.status(400).json({ success: false, error: 'مدة الحظر بالساعات يجب أن تكون أكبر من صفر وحتى سنة.' });
    }
    const ban = banIp(ip, reason, 'manual', durationHours * 60 * 60 * 1000);
    return res.json({ success: true, ban: {
      ip: ban.ip, reason: ban.reason, source: ban.source,
      createdAt: new Date(ban.createdAt).toISOString(), expiresAt: new Date(ban.expiresAt).toISOString(),
    } });
  });

  router.post('/api-bans/unban', (req: express.Request, res: express.Response) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip.trim() : '';
    res.set('Cache-Control', 'no-store');
    if (!isIpAddress(ip)) return res.status(400).json({ success: false, error: 'عنوان IP غير صالح.' });
    return res.json({ success: true, removed: unbanIp(ip) });
  });

  // Developer-API alerts (auth waves / quota / expiring keys) + thresholds.
  router.get('/api-alerts', async (req: express.Request, res: express.Response) => {
    const { alerts, config } = await listApiAlerts();
    res.set('Cache-Control', 'no-store').json({ success: true, alerts, config });
  });

  router.post('/api-alerts/config', async (req: express.Request, res: express.Response) => {
    const result = await updateAlertConfig(req.body);
    res.set('Cache-Control', 'no-store');
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });
    return res.json({ success: true, config: result.config, persisted: result.persisted });
  });

  router.post('/api-alerts/ack', async (req: express.Request, res: express.Response) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const result = await acknowledgeAlert(id);
    res.set('Cache-Control', 'no-store');
    if (!result.ok) return res.status(404).json({ success: false, error: result.error });
    return res.json({ success: true, alert: result.alert, persisted: result.persisted });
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
      res.json({ success: true, persisted, config: getPublicApiConfig(),
        message: persisted ? 'تم حفظ إعدادات الواجهة البرمجية.' : 'طُبقت الإعدادات محليًا، لكن تعذرت مزامنتها مع قاعدة البيانات.' });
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
      // Validate terms before replacing live config: a malformed rule
      // (bad regex, min>max, duplicate id) saved here silently breaks
      // extraction and is broadcast to every visitor.
      const termsValid = Array.isArray(newConfig?.terms) && newConfig.terms.length > 0 &&
        new Set(newConfig.terms.map(t => t?.id)).size === newConfig.terms.length &&
        newConfig.terms.every(t => t && /^[A-Z][A-Z0-9_]{0,39}$/.test(t.id) &&
          typeof t.name === 'string' && t.name.trim() && typeof t.flag === 'string' &&
          typeof t.regex === 'string' && t.regex.length <= 2000 &&
          Number.isFinite(t.min) && Number.isFinite(t.max) && t.min >= 0 && t.min <= t.max &&
          typeof t.isInverse === 'boolean' &&
          (() => { try { new RegExp(t.regex, 'i'); return true; } catch { return false; } })());
      const channelsValid = Array.isArray(newConfig?.channels) &&
        newConfig.channels.every(c => typeof c === 'string' && c.length <= 100);
      if (!termsValid || !channelsValid) {
        return res.status(400).json({ success: false, message: "بيانات غير صالحة: تحقق من قواعد العملات (معرف فريد، نمط صالح، حد أدنى لا يتجاوز الأقصى)" });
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
    // Honour an explicit desired state; blind flipping breaks on retries.
    appConfig.enableUserTracking = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !appConfig.enableUserTracking;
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
