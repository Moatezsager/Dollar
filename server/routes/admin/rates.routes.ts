import express from 'express';
import { rates } from '../../state';
import { appConfig, getAdminSafeConfig, saveConfigToSupabase } from '../../config';
import { Rates } from '../../types';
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
  saveToSupabase, 
  logPriceChange, 
  syncCheckRates 
} from '../../services/db.service';
import { updateStats } from '../../services/reporting.service';
import { getIO } from '../../socket/socket.service';
import { ALLOWED_GOLD_IDS } from '../../utils/helpers';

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
  target: 'all' | 'telegram' | 'facebook' = 'all'
): Promise<void> {
  const workerUrl = (process.env.WORKER_SERVER_URL || '').trim();
  const secret = (process.env.WORKER_INTERNAL_SECRET || '').trim();
  if (!workerUrl || !secret) {
    throw new Error('WORKER_SERVER_URL or WORKER_INTERNAL_SECRET is not configured; social publishing was not requested.');
  }

  const response = await fetch(`${workerUrl.replace(/\/+$/, '')}/api/internal/manual-broadcast`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Worker-Secret': secret,
      'User-Agent': 'Dollar-Price-Web/1.0'
    },
    body: JSON.stringify({ updates, target }),
    signal: AbortSignal.timeout(10000),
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
  const workerUrl = (process.env.WORKER_SERVER_URL || '').trim();
  const workerSecret = (process.env.WORKER_INTERNAL_SECRET || '').trim();

  if (!workerUrl || !workerSecret) {
    return {
      status: 503,
      body: {
        success: false,
        error: "Worker Server URL or secret is not configured (WORKER_SERVER_URL, WORKER_INTERNAL_SECRET)."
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
      res.json({ success: true, status });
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
    res.json({ success: true, message: "تم تفريغ الطابور والرسائل المعلقة بنجاح ✅" });
  });

  // Live Feed
  router.get('/live-feed', (req: express.Request, res: express.Response) => {
    res.json({ success: true, feed: liveFeed });
  });

  // Manual Extract
  router.post('/manual-extract', async (req: express.Request, res: express.Response) => {
    const { text } = req.body || {};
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
    
    let anyChanged = false;
    let configChanged = false;
    const manualUpdates: {id: string, name: string, oldVal: number, newVal: number, flag: string}[] = [];
    for (const item of extracted) {
      let term = appConfig.terms.find(t => t.id === item.code);
      if (!term && NEW_METAL_TERM_DEFAULTS[item.code]) {
        const addedTerm = { ...NEW_METAL_TERM_DEFAULTS[item.code] };
        appConfig.terms.push(addedTerm);
        term = addedTerm;
        configChanged = true;
      }

      const currentVal = rates.parallel[item.code];
      rates.previousParallel[item.code] = currentVal !== item.value ? (currentVal || item.value) : (rates.previousParallel[item.code] || currentVal || item.value);
      rates.parallel[item.code] = item.value;
      rates.lastChanged.parallel[item.code] = new Date().toISOString();
      anyChanged = true;

      if (term) {
        manualUpdates.push({
          id: item.code,
          name: term.name,
          oldVal: rates.previousParallel[item.code] || currentVal || item.value,
          newVal: item.value,
          flag: term.flag
        });
      }
    }
    
    if (configChanged) {
      await saveConfigToSupabase(appConfig);
      const io = getIO();
      if (io) {
        io.to('admin').emit('config_update', { config: getAdminSafeConfig() });
        io.except('admin').emit('config_update', { config: { terms: appConfig.terms } });
      }
    }

    if (anyChanged || manualUpdates.length > 0) {
      await syncCheckRates("استخراج المشرف");
      await saveToSupabase();
      deps.broadcastRatesUpdate(rates);

      if (manualUpdates.length > 0) {
        notifyWorkerManualBroadcast(manualUpdates, 'all').catch(e => {
          console.error("[Manual Extract Broadcast Error]:", e);
        });
      }
    }
    
    res.json({ 
      success: true, 
      message: `تم استخراج ${extracted.length} أسعار بنجاح ✅`,
      extracted 
    });
  });

  // Essale Fetch
  router.post('/fetch-essale', async (req: express.Request, res: express.Response) => {
    try {
      const response = await fetch("https://essale.ly/api/tick?fbclid=IwZXh0bgNhZW0CMTEAc3J0YwZhcHBfaWQPMjc1MjU0NjkyNTk4Mjc5AAEewyFcX9XSJyGppLrX8mTzJ93xM3OWsx5NXnMmXZIKhCsJGfiW1pNkKU2kwnk_aem_5dOdrJMZDqyD8p_DDrntEw");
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
          if (internalCode && item.v) {
            extractedRates[internalCode] = parseFloat(item.v);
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

      if (Object.keys(extractedRates).length > 0) {
        res.json({
          success: true,
          extractedRates,
          extractedDates,
          extractedDetails,
          unmatchedLines: detailed.unmatchedLines,
          duplicateCount: detailed.duplicateCount
        });
      } else {
        res.json({
          success: false,
          message: "لم يتمكن النظام من استخراج أي أسعار من النص المدخل",
          unmatchedLines: detailed.unmatchedLines
        });
      }
    } catch (err: any) {
      console.error("Extraction failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: `خطأ في الاستخراج: ${err.message || 'فشل العملية'}` });
      }
    }
  });

  // Manual Rates update
  router.post('/rates', async (req: express.Request, res: express.Response) => {
    try {
      const { updates } = req.body || {};
      if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
        return res.status(400).json({ success: false, message: "Invalid updates object" });
      }

      let anyChanged = false;
      let configChanged = false;
      let checkPriceUpdate: number | null = null;
      let checkOldPrice: number | null = null;
      const changedCurrencies: {id: string, name: string, oldVal: number, newVal: number, flag: string}[] = [];

      for (const [code, value] of Object.entries(updates)) {
        const numVal = typeof value === 'number' ? value : parseFloat(String(value));
        if (!Number.isFinite(numVal) || numVal <= 0) continue;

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

        const currentVal = rates.parallel[code];
        const hasChanged = true; // معاملة المدخلات اليدوية كتعديلات معتمدة ومطلوبة للنشر فوراً
        
        if (hasChanged) {
          rates.previousParallel[code] = currentVal !== numVal ? (currentVal || numVal) : (rates.previousParallel[code] || currentVal || numVal);
          rates.parallel[code] = numVal;
          rates.lastChanged.parallel[code] = new Date().toISOString();
          anyChanged = true;
          
          updateStats(code, numVal);

          const changeLog = {
            id: Math.random().toString(36).substring(2, 9),
            currencyCode: code,
            currencyName: term ? term.name : code,
            oldPrice: currentVal || 0,
            newPrice: numVal,
            source: "تعديل يدوي من المشرف",
            timestamp: new Date().toISOString()
          };
          await logPriceChange(changeLog);
        }

        // استبعاد صكوك الجمهورية والتجاري من قائمة النشر، والاحتفاظ بـ USD_CHECKS فقط
        if (code === 'USD_CHECKS' || code === 'USD_JBANK' || code === 'USD_NCB') {
          if (checkOldPrice === null) checkOldPrice = currentVal || numVal;
        } else if (term) {
          // في التحديث اليدوي / مستخرج النصوص: نضيف العملة أو المعدن لقائمة النشر
          const oldVal = hasChanged 
            ? (currentVal || numVal) 
            : (rates.previousParallel[code] || currentVal || numVal);

          changedCurrencies.push({
            id: code,
            name: term.name,
            oldVal: oldVal,
            newVal: numVal,
            flag: term.flag
          });
        }
      }

      // المزامنة الفورية لثلاثي الصكوك (دولار صكوك، صكوك تجاري، صكوك جمهورية)
      if (checkPriceUpdate !== null) {
        const synced = await syncCheckRates("تعديل يدوي من المشرف", checkPriceUpdate);
        if (synced) anyChanged = true;

        changedCurrencies.push({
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
          io.to('admin').emit('config_update', { config: getAdminSafeConfig() });
          io.except('admin').emit('config_update', { config: { terms: appConfig.terms } });
        }
      }

      if (anyChanged || changedCurrencies.length > 0) {
        rates.lastUpdated = new Date().toISOString();
        await saveToSupabase('parallel');
        deps.broadcastRatesUpdate(rates);

        if (changedCurrencies.length > 0) {
          console.log(`[Admin Update] Requesting Worker publication of ${changedCurrencies.length} manual updates...`);
          notifyWorkerManualBroadcast(changedCurrencies, 'all').catch(err => {
            console.error("[Admin Update] Social broadcast error:", err);
          });
        }
      }

      res.json({ 
        success: true, 
        message: anyChanged || changedCurrencies.length > 0
          ? `تم تحديث الأسعار وحفظها (${changedCurrencies.length} صنف/عملة). النشر عبر Worker يُتابَع في سجل النشر.`
          : "لم يتم تحديد أي أسعار صالحة للحفظ" 
      });
    } catch (err: any) {
      console.error("Rates update failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: `خطأ أثناء الحفظ: ${err.message || 'فشل العملية'}` });
      }
    }
  });

  return router;
}

export default createAdminRatesRouter;
