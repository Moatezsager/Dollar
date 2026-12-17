import express from 'express';
import { getWorkerServerUrl } from '../../services/worker-url';
import { rates } from '../../state';
import { appConfig, saveConfigToSupabase } from '../../config';
import { PriceChangeLog, Rates } from '../../types';
import { 
  extractRatesFromText,
  extractRatesDetailedFromText,
  liveFeed,
  clearLiveFeed,
  isCblFetchEnabled, 
  setCblFetchEnabled, 
  getCblStatusInfo 
} from '../../services/scraper.service';
import { 
  initializeRatesFromDB,
  saveToSupabase, 
  logPriceChange,
  logPriceChangesBatch, 
  syncCheckRates,
  recordManualPriceOverrides,
  CHECK_TRIO
} from '../../services/db.service';
import { updateStats } from '../../services/reporting.service';
import { getIO } from '../../socket/socket.service';
import { ALLOWED_GOLD_IDS } from '../../utils/helpers';
import { findSuspiciousManualRates, suspiciousManualRatesMessage } from '../../services/manual-rate-guard';

const ADMIN_CURRENCY_LABELS: Record<string, { name: string; flag: string }> = {
  USD: { name: "دولار أمريكي (كاش)", flag: "us" },
  USD_CHECKS: { name: "دولار أمريكي (صكوك)", flag: "us" },
  USD_JBANK: { name: "صكوك الجمهورية", flag: "us" },
  USD_BCD: { name: "صكوك التجارة", flag: "us" },
  USD_NCB: { name: "صكوك التجاري", flag: "us" },
  USD_AB: { name: "صكوك الأمان", flag: "us" },
  USD_WB: { name: "صكوك الوحدة", flag: "us" },
  EUR: { name: "يورو", flag: "eu" },
  GBP: { name: "جنيه إسترليني", flag: "gb" },
  TND: { name: "دينار تونسي", flag: "tn" },
  TRY: { name: "ليرة تركية", flag: "tr" },
  EGP: { name: "جنيه مصري", flag: "eg" },
  USD_TR: { name: "حوالات تركيا", flag: "tr" },
  USD_AE: { name: "حوالات دبي", flag: "ae" },
  USD_CN: { name: "حوالات الصين", flag: "cn" },
  AED: { name: "درهم إماراتي", flag: "ae" },
  SAR: { name: "ريال سعودي", flag: "sa" },
  QAR: { name: "ريال قطري", flag: "qa" },
  JOD: { name: "دينار أردني", flag: "jo" },
  BHD: { name: "دينار بحريني", flag: "bh" },
  KWD: { name: "دينار كويتي", flag: "kw" },
  CNY: { name: "يوان صيني", flag: "cn" },
  GOLD_EXT_18: { name: "ذهب خارجي 18", flag: "gold" },
  GOLD_EXT_21: { name: "ذهب خارجي 21", flag: "gold" },
  GOLD_SCRAP_18: { name: "ذهب كسر 18", flag: "gold" },
  GOLD_SCRAP_21: { name: "ذهب كسر 21", flag: "gold" },
  GOLD_CAST_18: { name: "ذهب مسبوك 18", flag: "gold" },
  GOLD_CAST_24: { name: "ذهب مسبوك 24", flag: "gold" },
  GOLD_LIRA_8G: { name: "ليرة ذهب 8 جرام", flag: "gold" },
  GOLD_LIRA_14G: { name: "ليرة ذهب 14 جرام", flag: "gold" },
  GOLD_MUJARA_14G: { name: "مجارة ذهب 14", flag: "gold" },
  GOLD_OUNCE_24: { name: "أوقية ذهب 24", flag: "gold" },
  SILVER_CAST_1000: { name: "مسبوك فضة", flag: "silver" },
  SILVER_BAR: { name: "سبائك فضة", flag: "silver" }
};

async function writePriceChangeLogs(changes: PriceChangeLog[]): Promise<void> {
  const finalChanges = new Map<string, PriceChangeLog>();
  for (const change of changes) {
    const first = finalChanges.get(change.currencyCode);
    finalChanges.set(change.currencyCode, { ...change, oldPrice: first?.oldPrice ?? change.oldPrice });
  }
  const savedChanges = [...finalChanges.values()];
  for (const change of savedChanges) updateStats(change.currencyCode, change.newPrice);
  if (typeof logPriceChangesBatch === 'function') await logPriceChangesBatch(savedChanges);
  else await Promise.all(savedChanges.map(change => logPriceChange(change)));
}

function snapshotParallelState() {
  return {
    parallel: { ...rates.parallel },
    previousParallel: { ...rates.previousParallel },
    lastChangedParallel: { ...rates.lastChanged.parallel },
    lastUpdated: rates.lastUpdated
  };
}

function restoreParallelState(snapshot: ReturnType<typeof snapshotParallelState>) {
  rates.parallel = snapshot.parallel;
  rates.previousParallel = snapshot.previousParallel;
  rates.lastChanged.parallel = snapshot.lastChangedParallel;
  rates.lastUpdated = snapshot.lastUpdated;
}

let manualPriceWrite = Promise.resolve();
function serializeManualPriceWrite(handler: (req: express.Request, res: express.Response) => Promise<unknown>) {
  return (req: express.Request, res: express.Response) => {
    const next = manualPriceWrite.then(() => {
      if (!res.headersSent && !res.destroyed) return handler(req, res);
    });
    manualPriceWrite = next.then(() => {}, () => {});
    return next;
  };
}

const NEW_METAL_TERM_DEFAULTS: Record<string, { id: string; name: string; regex: string; min: number; max: number; isInverse: boolean; flag: string }> = {
  GOLD_OUNCE_24: {
    id: "GOLD_OUNCE_24",
    name: "أوقية ذهب 24",
    regex: "(?:أوقية|اوقية|أونصة|اونصة)(?:\\s*ذهب)?\\s*(?:عيار\\s*)?24(?:\\s*وزن\\s*\\d+(?:[\\.,]\\d+)?\\s*(?:جرام|غرام|جم|ج)?)?[^\\d\\n]{0,30}(\\d{1,6}(?:[\\.,]\\d+)?)",
    min: 1000,
    max: 200000,
    isInverse: false,
    flag: "gold"
  },
  SILVER_BAR: {
    id: "SILVER_BAR",
    name: "سبائك فضة",
    regex: "(?:(?:سبائك|سبيكة)\\s*(?:ال)?فضة(?:\\s*\\([^)\\n]{1,30}\\))?|فضة\\s*(?:نادر\\s*التركية|سبائك|سبيكة))[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?",
    min: 1,
    max: 1000,
    isInverse: false,
    flag: "silver"
  }
};

async function notifyWorkerManualBroadcast(
  updates: { id: string; name: string; oldVal: number; newVal: number; flag: string }[],
  target: 'all' | 'telegram' | 'facebook' = 'all',
  timeoutMs = 10000,
  queueOnly = false
): Promise<void> {
  const workerUrl = getWorkerServerUrl();
  const secret = (process.env.WORKER_INTERNAL_SECRET || '').trim();
  if (!workerUrl || !secret) {
    throw new Error('WORKER_SERVER_URL (or legacy WORKER_URL) or WORKER_INTERNAL_SECRET is not configured; social publishing was not requested.');
  }

  const endpoint = queueOnly ? 'queue-saved-rates' : 'manual-broadcast';
  const response = await fetch(`${workerUrl.replace(/\/+$/, '')}/api/internal/${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Worker-Secret': secret,
      'User-Agent': 'Dollar-Price-Web/1.0'
    },
    body: JSON.stringify({ updates, target }),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error'
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.success !== true) {
    throw new Error(`Worker manual broadcast was not confirmed (HTTP ${response.status}). Check Worker publishing logs.`);
  }
  console.log(`[WebServer] Worker confirmed the manual broadcast request for ${updates.length} updates.`);
}

export interface AdminRatesDeps {
  broadcastRatesUpdate: (rates: Rates) => void;
}

// ─── Worker Server Proxy Helper ───────────────────────────────────────────────
/**
 * Sends a fire-and-forget job trigger to the Worker Server.
 * Returns the Worker's response or a fallback error object.
 */
async function callWorkerJob(jobName: string): Promise<{ status: number; body: any }> {
  const workerUrl = getWorkerServerUrl();
  const workerSecret = (process.env.WORKER_INTERNAL_SECRET || '').trim();

  if (!workerUrl || !workerSecret) {
    return {
      status: 503,
      body: {
        success: false,
        error: "Worker Server URL or secret is not configured (WORKER_SERVER_URL or legacy WORKER_URL, WORKER_INTERNAL_SECRET)."
      }
    };
  }

  try {
    const res = await fetch(`${workerUrl.replace(/\/$/, '')}/internal/jobs/${jobName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-secret': workerSecret,
        'User-Agent': 'Dollar-Price-Web/1.0'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10000) // 10 second timeout for the proxy call
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } catch (err: any) {
    console.error(`[AdminRates→Worker] Failed to call Worker job '${jobName}':`, err?.message || err);
    return {
      status: 503,
      body: {
        success: false,
        error: `Could not reach Worker Server: ${err?.message || 'Connection error'}`
      }
    };
  }
}

export function createAdminRatesRouter(deps: AdminRatesDeps): express.Router {
  const router = express.Router();

  // ─── Refresh (Delegated to Worker) ────────────────────────────────────────

  // Manual Full Refresh → Worker
  router.post('/refresh', async (req: express.Request, res: express.Response) => {
    try {
      console.log(`[Admin] Manual full refresh — delegating to Worker Server...`);
      const { status, body } = await callWorkerJob('refresh');
      res.status(status === 202 ? 202 : status).json({
        success: status === 202 || status === 200,
        message: status === 202
          ? "تم إرسال طلب التحديث الشامل إلى الـ Worker Server بنجاح — سيبدأ الجلب فوراً."
          : body?.message || body?.error || "فشل إرسال الطلب إلى الـ Worker.",
        worker_response: body
      });
    } catch (err) {
      console.error("Manual refresh failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "فشل التحديث اليدوي" });
      }
    }
  });

  // Manual Official Rates Refresh (CBL) → Worker
  router.post('/refresh-official', async (req: express.Request, res: express.Response) => {
    try {
      console.log(`[Admin] Manual CBL refresh — delegating to Worker Server...`);
      const { status, body } = await callWorkerJob('cbl');
      res.status(status === 202 ? 202 : status).json({
        success: status === 202 || status === 200,
        message: status === 202
          ? "تم إرسال طلب تحديث أسعار المصرف المركزي إلى الـ Worker Server بنجاح."
          : body?.message || body?.error || "فشل إرسال الطلب إلى الـ Worker.",
        worker_response: body
      });
    } catch (err: any) {
      console.error("Manual official refresh failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "فشل التحديث اليدوي للسعر الرسمي: " + (err?.message || err) });
      }
    }
  });

  // ─── CBL Status (Local — reads from in-memory state) ─────────────────────

  // Get Central Bank Scraper Status
  router.get('/cbl-status', (req: express.Request, res: express.Response) => {
    try {
      const status = getCblStatusInfo();
      // Legacy Web-local state only; Worker owns the real CBL job.
      res.json({ success: true, status, scope: 'web-local-legacy', authoritative: false });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Toggle Central Bank Scraper Enabled / Disabled
  router.post('/cbl-toggle', (req: express.Request, res: express.Response) => {
    try {
      const { enabled } = req.body;
      const nextEnabled = typeof enabled === 'boolean' ? enabled : !isCblFetchEnabled;
      setCblFetchEnabled(nextEnabled);
      const status = getCblStatusInfo();

      res.json({ 
        success: true, 
        message: nextEnabled ? "تم تنشيط دالة جلب أسعار المصرف المركزي" : "تم إيقاف تنشيط دالة جلب أسعار المصرف المركزي", 
        enabled: nextEnabled,
        status 
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Queue & RAM Clear Queue
  router.post('/clear-queue', (req: express.Request, res: express.Response) => {
    clearLiveFeed();
    res.json({ success: true, message: "تم تفريغ سجل الرسائل الحية المحلي في Dollar. طابور النشر الفعلي في Worker ولم يُمس." });
  });

  // Live Feed
  router.get('/live-feed', (req: express.Request, res: express.Response) => {
    res.json({ success: true, feed: liveFeed });
  });

  // Manual Extract
  router.post('/manual-extract', serializeManualPriceWrite(async (req, res) => {
    try {
      const { text, publishToSocial, confirmLargeChange } = req.body || {};
      const shouldPublishToSocial = publishToSocial === true;
      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ success: false, message: "Text is required" });
      }
      if (text.length > 50000) {
        return res.status(400).json({ success: false, message: "Text exceeds maximum allowed length" });
      }

      const rawExtracted = extractRatesFromText(text, { preferBuy: true, includeSmartAliases: true });
      
      // Filter to keep only specific gold/metals if the term is a metal, while keeping other currencies
      const extracted = rawExtracted.filter(item => {
        const isMetal = item.code === "GOLD" || item.code.startsWith("GOLD_") || item.code.startsWith("SILVER_");
        if (isMetal) {
          return ALLOWED_GOLD_IDS.includes(item.code);
        }
        return true;
      });
      
      if (extracted.length === 0) {
        return res.json({ success: false, message: "لم يتم العثور على أي أسعار في هذا النص" });
      }

      if (!rates.lastUpdated || !(rates.parallel?.USD >= 5.5)) {
        await initializeRatesFromDB(true);
      }

      // Typo guard: an implausible jump saves nothing until confirmed.
      if (confirmLargeChange !== true) {
        const suspicious = findSuspiciousManualRates(
          extracted.map(item => ({ code: item.code, value: item.value })),
          rates.parallel, appConfig.terms);
        if (suspicious.length) {
          return res.status(409).json({
            success: false, needsConfirmation: true, suspicious,
            message: suspiciousManualRatesMessage(suspicious)
          });
        }
      }

      const snapshot = snapshotParallelState();
      const nowIso = new Date().toISOString();
      let anyChanged = false;
      let unchangedCount = 0;
      let socialPublished = false;
      let socialWarning: string | undefined;
      let configChanged = false;
      const changeLogs: PriceChangeLog[] = [];
      const manualUpdates: {id: string, name: string, oldVal: number, newVal: number, flag: string}[] = [];

      for (const item of extracted) {
        let term = appConfig.terms.find(t => t.id === item.code);
        if (!term && NEW_METAL_TERM_DEFAULTS[item.code]) {
          const addedTerm = { ...NEW_METAL_TERM_DEFAULTS[item.code] };
          appConfig.terms.push(addedTerm);
          term = addedTerm;
          configChanged = true;
        }
        const meta = ADMIN_CURRENCY_LABELS[item.code];
        const displayName = term ? term.name : (meta ? meta.name : item.code);
        const displayFlag = term ? term.flag : (meta ? meta.flag : 'ly');

        const currentVal = rates.parallel[item.code];
        if (currentVal === item.value) {
          // Re-entering the same price is not a change: it must not renew
          // lastChanged (gold rule), log a change, or publish as new.
          unchangedCount++;
          continue;
        }
        rates.previousParallel[item.code] = currentVal || item.value;
        rates.parallel[item.code] = item.value;
        rates.lastChanged.parallel[item.code] = nowIso;
        anyChanged = true;

        changeLogs.push({
          id: Math.random().toString(36).substring(2, 9),
          currencyCode: item.code,
          currencyName: displayName,
          oldPrice: currentVal || 0,
          newPrice: item.value,
          source: "استخراج المشرف",
          timestamp: nowIso
        });

        manualUpdates.push({
          id: item.code,
          name: displayName,
          oldVal: rates.previousParallel[item.code] || currentVal || item.value,
          newVal: item.value,
          flag: displayFlag
        });
      }
      
      if (configChanged) {
        await saveConfigToSupabase(appConfig);
        const io = getIO();
        if (io) {
          io.emit('config_update', { config: { terms: appConfig.terms } });
        }
      }

      if (extracted.length > 0) {
        await syncCheckRates("استخراج المشرف", undefined, changeLogs);
        rates.lastUpdated = nowIso;
        const saveResult = await saveToSupabase('parallel', { manual: true });
        const saved = { ...rates.parallel };

        if (saveResult?.skipped || (saveResult?.ok === false && !saveResult.savedTables.includes('parallel_rates'))) {
          restoreParallelState(snapshot);
          if (res.headersSent || res.destroyed) return;
          return res.status(503).json({
            success: false,
            message: 'تعذر حفظ الأسعار المستخرجة في قاعدة البيانات.'
          });
        }
        await writePriceChangeLogs(changeLogs);

        if (typeof recordManualPriceOverrides === 'function') {
          recordManualPriceOverrides(changeLogs.map(c => ({
            code: c.currencyCode,
            newPrice: c.newPrice,
            oldPrice: c.oldPrice,
            timestamp: c.timestamp
          })));
        }

        deps.broadcastRatesUpdate(rates);

        const publishUpdates = manualUpdates
          .filter(item => !CHECK_TRIO.some(id => id === item.id) || saved[item.id] === saved.USD_CHECKS)
          .map(item => ({ ...item, newVal: saved[item.id] }));
        if (publishUpdates.length > 0) {
          try {
            await notifyWorkerManualBroadcast(publishUpdates, 'all', shouldPublishToSocial ? 2500 : 10000, !shouldPublishToSocial);
            socialPublished = true;
          } catch (e: any) {
            console.error("[Manual Extract Broadcast Error]:", e);
            socialWarning = e?.message || 'تعذر تأكيد النشر عبر Worker';
          }
        }
      }
      
      if (res.headersSent || res.destroyed) return;
      res.json({
        success: true,
        message: `تم استخراج ${extracted.length} سعر: ${manualUpdates.length} تغيّر وحُفظ${unchangedCount ? `، و${unchangedCount} دون تغيير فلم يُجدَّد وقته` : ''}${socialWarning ? '، لكن تعذر تأكيد النشر عبر Worker' : ''}.`,
        extracted,
        changedCount: manualUpdates.length,
        unchangedCount,
        socialRequested: shouldPublishToSocial,
        socialPublished,
        ...(socialWarning ? { socialWarning } : {})
      });
    } catch (err: any) {
      console.error("Manual extract failed:", err);
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ success: false, message: `خطأ أثناء الحفظ: ${err?.message || 'فشل العملية'}` });
      }
    }
  }));

  // Essale Fetch
  router.post('/fetch-essale', async (req: express.Request, res: express.Response) => {
    try {
      const response = await fetch("https://essale.ly/api/tick", { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Dollar-Price-Web/1.0' } });
      if (!response.ok) throw new Error(`Essale HTTP ${response.status}`);
      const data = await response.json();
      
      const mapping: Record<string, string> = {
        "USD": "USD",
        "CJM": "USD_AE",
        "TUR": "TRY",
        "TUN": "TND",
        "EUR": "EUR",
        "GBP": "GBP",
        "EGP": "EGP",
        "CTT": "JOD",
        "GOLD": "GOLD_SCRAP_18",
        "SLVR": "SILVER_SCRAP"
      };
      
      const extractedRates: Record<string, number> = {};
      const extractedDates: Record<string, string> = {};
      
      if (Array.isArray(data)) {
        data.forEach((item: any) => {
          const internalCode = mapping[item.n];
          const parsed = parseFloat(item.v);
          if (internalCode && Number.isFinite(parsed) && parsed > 0) {
            extractedRates[internalCode] = parsed;
            if (item.d) {
              extractedDates[internalCode] = item.d;
            }
          }
        });
      }

      if (Object.keys(extractedRates).length > 0) {
        res.json({ success: true, extractedRates, extractedDates });
      } else {
        res.json({ success: false, message: "لم يتم العثور على أسعار مطابقة" });
      }
    } catch (err: any) {
      console.error("Essale fetch failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: `خطأ في جلب البيانات: ${err.message || 'فشل العملية'}` });
      }
    }
  });

  // Extract from text
  router.post('/extract', async (req: express.Request, res: express.Response) => {
    try {
      const { text } = req.body || {};
      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ success: false, message: "No text provided" });
      }
      if (text.length > 50000) {
        return res.status(400).json({ success: false, message: "Text exceeds maximum allowed length" });
      }
      
      const extractedRates: Record<string, number> = {};
      const extractedDates: Record<string, string> = {};
      const extractedDetails: Record<string, { priceType: 'buy' | 'single' | 'sell_fallback'; buyPrice?: number; sellPrice?: number }> = {};
      const detailed = extractRatesDetailedFromText(text, { preferBuy: true, includeSmartAliases: true });
      
      // Filter to keep only specific gold/metals if the term is a metal, while keeping other currencies
      const results = detailed.items.filter(item => {
        const isMetal = item.code === "GOLD" || item.code.startsWith("GOLD_") || item.code.startsWith("SILVER_");
        if (isMetal) {
          return ALLOWED_GOLD_IDS.includes(item.code);
        }
        return true;
      });
      
      for (const item of results) {
        extractedRates[item.code] = item.value;
        if (item.date) {
          extractedDates[item.code] = item.date;
        }
        if (item.priceType) {
          extractedDetails[item.code] = {
            priceType: item.priceType,
            ...(item.buyPrice !== undefined ? { buyPrice: item.buyPrice } : {}),
            ...(item.sellPrice !== undefined ? { sellPrice: item.sellPrice } : {})
          };
        }
      }

      if (res.headersSent || res.destroyed) return;
      if (Object.keys(extractedRates).length > 0) {
        res.json({
          success: true,
          extractedRates,
          extractedDates,
          extractedDetails,
          unmatchedLines: detailed.unmatchedLines,
          warnings: detailed.warnings,
          duplicateCount: detailed.duplicateCount
        });
      } else {
        res.json({
          success: false,
          message: "لم يتمكن النظام من استخراج أي أسعار من النص المدخل",
          unmatchedLines: detailed.unmatchedLines,
          warnings: detailed.warnings
        });
      }
    } catch (err: any) {
      console.error("Extraction failed:", err);
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ success: false, message: `خطأ في الاستخراج: ${err.message || 'فشل العملية'}` });
      }
    }
  });

  // Manual Rates update
  router.post('/rates', serializeManualPriceWrite(async (req, res) => {
    try {
      const { updates, publishToSocial, queueAfterSave, confirmLargeChange } = req.body || {};
      const shouldPublishToSocial = publishToSocial === true;

      if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
        return res.status(400).json({ success: false, message: "Invalid updates object" });
      }

      const validEntries: Array<[string, number]> = [];
      for (const [code, value] of Object.entries(updates)) {
        if (typeof code !== 'string' || !code.trim()) continue;
        const numVal = typeof value === 'number' ? value : parseFloat(String(value));
        if (!Number.isFinite(numVal) || numVal <= 0) continue;
        validEntries.push([code.trim(), numVal]);
      }

      if (validEntries.length === 0) {
        return res.status(400).json({ success: false, message: "لم يتم تحديد أي أسعار صالحة أكبر من صفر للحفظ" });
      }
      const knownCodes = new Set([...appConfig.terms.map(t => t.id), ...Object.keys(ADMIN_CURRENCY_LABELS), ...ALLOWED_GOLD_IDS]);
      const unknownCodes = validEntries.map(([code]) => code).filter(code => !knownCodes.has(code));
      if (unknownCodes.length) {
        return res.status(400).json({ success: false, message: `أصناف غير معروفة لم تُحفظ: ${unknownCodes.join('، ')}. أضف الصنف في إعدادات العملات أولًا.` });
      }

      // Ensure memory snapshot includes current DB rates (e.g. reference USD) before merging partial updates.
      if (!rates.lastUpdated || !(rates.parallel?.USD >= 5.5)) {
        await initializeRatesFromDB(true);
      }

      // Typo guard: an implausible jump saves nothing until confirmed.
      if (confirmLargeChange !== true) {
        const suspicious = findSuspiciousManualRates(
          validEntries.map(([code, value]) => ({ code, value, name: ADMIN_CURRENCY_LABELS[code]?.name })),
          rates.parallel, appConfig.terms);
        if (suspicious.length) {
          return res.status(409).json({
            success: false, needsConfirmation: true, suspicious,
            message: suspiciousManualRatesMessage(suspicious)
          });
        }
      }

      const snapshot = snapshotParallelState();
      const nowIso = new Date().toISOString();
      let anyChanged = false;
      let unchangedCount = 0;
      let configChanged = false;
      let checkPriceUpdate: number | null = null;
      let checkOldPrice: number | null = null;
      const changeLogs: PriceChangeLog[] = [];
      const changedCurrencies: {id: string, name: string, oldVal: number, newVal: number, flag: string}[] = [];

      for (const [code, numVal] of validEntries) {
        // التقاط أي تحديث يخص ثلاثي الصكوك
        if (code === 'USD_CHECKS' || code === 'USD_JBANK' || code === 'USD_NCB') {
          checkPriceUpdate = numVal;
        }

        let term = appConfig.terms.find(t => t.id === code);
        if (!term && NEW_METAL_TERM_DEFAULTS[code]) {
          const addedTerm = { ...NEW_METAL_TERM_DEFAULTS[code] };
          appConfig.terms.push(addedTerm);
          term = addedTerm;
          configChanged = true;
        }

        const meta = ADMIN_CURRENCY_LABELS[code];
        const displayName = term ? term.name : (meta ? meta.name : code);
        const displayFlag = term ? term.flag : (meta ? meta.flag : 'ly');
        const currentVal = rates.parallel[code];
        if (currentVal === numVal) {
          // Same price re-entered: no lastChanged renewal, no change log,
          // no social publish. The save below still merges newer Worker data.
          unchangedCount++;
          if (code === 'USD_CHECKS' || code === 'USD_JBANK' || code === 'USD_NCB') {
            if (checkOldPrice === null) checkOldPrice = currentVal;
          }
          continue;
        }
        rates.previousParallel[code] = currentVal || numVal;
        rates.parallel[code] = numVal;
        rates.lastChanged.parallel[code] = nowIso;
        anyChanged = true;

        changeLogs.push({
          id: Math.random().toString(36).substring(2, 9),
          currencyCode: code,
          currencyName: displayName,
          oldPrice: currentVal || 0,
          newPrice: numVal,
          source: "تعديل يدوي من المشرف",
          timestamp: nowIso
        });

        // استبعاد صكوك الجمهورية والتجاري من قائمة النشر، والاحتفاظ بـ USD_CHECKS فقط
        if (code === 'USD_CHECKS' || code === 'USD_JBANK' || code === 'USD_NCB') {
          if (checkOldPrice === null) checkOldPrice = currentVal || numVal;
        } else {
          changedCurrencies.push({
            id: code,
            name: displayName,
            oldVal: currentVal || numVal,
            newVal: numVal,
            flag: displayFlag
          });
        }
      }

      // المزامنة الفورية لثلاثي الصكوك (دولار صكوك، صكوك تجاري، صكوك جمهورية)
      if (checkPriceUpdate !== null) {
        const synced = await syncCheckRates("تعديل يدوي من المشرف", checkPriceUpdate, changeLogs);
        if (synced) anyChanged = true;

        if (rates.parallel.USD_CHECKS === checkPriceUpdate && snapshot.parallel.USD_CHECKS !== checkPriceUpdate) changedCurrencies.push({
          id: 'USD_CHECKS',
          name: 'دولار أمريكي (صكوك)',
          oldVal: checkOldPrice !== null ? checkOldPrice : checkPriceUpdate,
          newVal: checkPriceUpdate,
          flag: 'us'
        });
      }

      if (configChanged) {
        await saveConfigToSupabase(appConfig);
        const io = getIO();
        if (io) {
          io.emit('config_update', { config: { terms: appConfig.terms } });
        }
      }

      rates.lastUpdated = nowIso;
      const saveResult = await saveToSupabase('parallel', { manual: true });

      if (saveResult?.skipped || (saveResult?.ok === false && !saveResult.savedTables.includes('parallel_rates'))) {
        restoreParallelState(snapshot);
        if (res.headersSent || res.destroyed) return;
        return res.status(503).json({
          success: false,
          message: 'تعذر حفظ الأسعار في قاعدة البيانات.'
        });
      }
      await writePriceChangeLogs(changeLogs);

      if (typeof recordManualPriceOverrides === 'function') {
        const overrideEntries = changeLogs.map(c => ({
          code: c.currencyCode,
          newPrice: c.newPrice,
          oldPrice: c.oldPrice,
          timestamp: c.timestamp
        }));
        if (checkPriceUpdate !== null) {
          for (const checkId of ['USD_CHECKS', 'USD_JBANK', 'USD_NCB']) {
            if (rates.parallel[checkId] === checkPriceUpdate && !overrideEntries.some(e => e.code === checkId)) {
              overrideEntries.push({
                code: checkId,
                newPrice: checkPriceUpdate,
                oldPrice: snapshot.parallel[checkId] || 0,
                timestamp: nowIso
              });
            }
          }
        }
        recordManualPriceOverrides(overrideEntries);
      }

      // Push live prices to visitors immediately via Socket.IO once persisted.
      deps.broadcastRatesUpdate(rates);

      let socialPublished = false;
      let socialWarning: string | undefined;

      if ((shouldPublishToSocial || queueAfterSave === true) && changedCurrencies.length > 0) {
        try {
          console.log(`[Admin Update] Optional social publish requested for ${changedCurrencies.length} updates...`);
          await notifyWorkerManualBroadcast(changedCurrencies, 'all', shouldPublishToSocial ? 2500 : 10000, !shouldPublishToSocial);
          socialPublished = true;
        } catch (err: any) {
          console.error("[Admin Update] Optional social broadcast error:", err);
          socialWarning = err?.message || 'تعذر تأكيد النشر عبر Worker';
        }
      }

      if (res.headersSent || res.destroyed) return;

      const savedCount = validEntries.length;
      const unchangedNote = unchangedCount ? ` (${unchangedCount} دون تغيير فلم يُجدَّد وقته)` : '';
      const message = shouldPublishToSocial
        ? socialPublished
          ? `تم حفظ ${savedCount} سعر وتحديث شاشات الزوار وإرسال طلب النشر لمنصات التواصل بنجاح.`
          : `تم حفظ ${savedCount} سعر وتحديث شاشات الزوار، لكن تعذر تأكيد النشر على منصات التواصل.`
        : queueAfterSave === true && socialPublished
          ? `تم حفظ ${savedCount} سعر وإرسال التحديثات إلى طابور Worker.`
          : queueAfterSave === true && socialWarning
            ? `تم حفظ ${savedCount} سعر، وتعذر تأكيد إضافتها إلى الطابور.`
            : `تم حفظ ${savedCount} سعر في قاعدة البيانات وتحديث شاشات الزوار مباشرة.${unchangedNote}`;

      res.json({
        success: true,
        savedCount,
        unchangedCount,
        socialRequested: shouldPublishToSocial,
        socialPublished,
        ...(socialWarning ? { socialWarning } : {}),
        message
      });
    } catch (err: any) {
      console.error("Rates update failed:", err);
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ success: false, message: `خطأ أثناء الحفظ: ${err.message || 'فشل العملية'}` });
      }
    }
  }));

  return router;
}

export default createAdminRatesRouter;
