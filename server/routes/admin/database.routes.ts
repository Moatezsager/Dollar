import express from 'express';
import { rates } from '../../state';
import { appConfig } from '../../config';
import { supabase, supabaseAnonKey } from '../../db';
import { Rates } from '../../types';
import { 
  clearDbCache, 
  recentChangesLog, 
  syncCheckRates 
} from '../../services/db.service';
import { broadcastRateChanges } from '../../services/social.service';
import { fetchHistoryFromSupabase } from '../../services/db.service';
import { getIO } from '../../socket/socket.service';
import { obfuscateData } from '../../utils/helpers';
import { requestWorkerMaintenance } from '../../services/worker-maintenance.service';
import { findSuspiciousManualRates, suspiciousManualRatesMessage } from '../../services/manual-rate-guard';

export interface AdminDatabaseDeps {
  broadcastRatesUpdate: (rates: Rates) => void;
  clearUserLogs: () => void;
}

export function createAdminDatabaseRouter(deps: AdminDatabaseDeps): express.Router {
  const router = express.Router();
  const publishHistoryCorrection = async () => {
    try {
      const readStartedAt = new Date().toISOString();
      const corrected = await fetchHistoryFromSupabase(true);
      getIO()?.emit('history_update', { history: obfuscateData(corrected), readStartedAt });
      return true;
    } catch {
      console.error('[History] Record saved, but corrected history could not be broadcast.');
      return false;
    }
  };

  // Records management
  router.get('/records/:market/:currency', async (req: express.Request, res: express.Response) => {
    const { market, currency } = req.params;
    if (!['official', 'parallel'].includes(market) || !/^[A-Z][A-Z0-9_]{0,39}$/.test(currency)) {
      return res.status(400).json({ success: false, message: 'بيانات غير صالحة' });
    }
    const table = market === 'official' ? 'official_rates' : 'parallel_rates';

    if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) {
      return res.status(500).json({ success: false, message: "قاعدة البيانات غير متصلة" });
    }
    
    try {
      // Page deeper than one snapshot window: a rarely-updated item (gold)
      // may not appear in the latest 500 full-map rows at all, which the
      // panel then reported as "no records". Bounded at 5,000 rows.
      const records: any[] = [];
      let scanned = 0;
      for (let offset = 0; offset < 5000 && records.length < 200; offset += 500) {
        const { data, error } = await supabase
          .from(table)
          .select('id, recorded_at, rates, usd')
          .order('recorded_at', { ascending: false })
          .range(offset, offset + 499)
          .abortSignal(AbortSignal.timeout(10000));
        if (error) throw error;
        scanned += data.length;
        for (const row of data) {
          const value = currency === 'USD' ? (row.usd ?? row.rates?.USD ?? null) : (row.rates ? row.rates[currency] : null);
          if (value !== null && value !== undefined) records.push({ id: row.id, recorded_at: row.recorded_at, value });
          if (records.length >= 200) break;
        }
        if (data.length < 500) break;
      }
      res.json({ success: true, records, scannedRows: scanned });
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: err.message });
      }
    }
  });

  router.put('/records/:market/:id', async (req: express.Request, res: express.Response) => {
    const { market, id } = req.params;
    const { currency, value, confirmLargeChange } = req.body || {};
    const table = market === 'official' ? 'official_rates' : 'parallel_rates';
    const numericValue = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!['official', 'parallel'].includes(market) || typeof currency !== 'string' || !/^[A-Z][A-Z0-9_]{0,39}$/.test(currency) || !Number.isFinite(numericValue) || numericValue <= 0 || numericValue > 10000000) {
      return res.status(400).json({ success: false, message: 'بيانات التصحيح غير صالحة' });
    }
    
    if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) {
      return res.status(500).json({ success: false, message: "قاعدة البيانات غير متصلة" });
    }
    
    try {
      const { data: existing, error: fetchError } = await supabase
        .from(table)
        .select('rates, usd')
        .eq('id', id)
        .maybeSingle();

      if (fetchError) throw fetchError;
      if (!existing) return res.status(404).json({ success: false, message: 'السجل غير موجود' });
      // Correcting must not invent an observation for an item this
      // snapshot never carried.
      if (currency !== 'USD' && !(currency in (existing.rates || {}))) {
        return res.status(400).json({ success: false, message: 'هذا الصنف غير موجود في هذا السجل أصلاً' });
      }
      
      // Typo guard: block a correction far from both the stored value and
      // the live price, but always allow fixing a wrong stored value back
      // toward the live price. Confirmation overrides with a clear message.
      if (confirmLargeChange !== true) {
        const storedValue = currency === 'USD' ? (existing.usd ?? existing.rates?.USD) : existing.rates?.[currency];
        const liveValue = (market === 'official' ? rates.official : rates.parallel)?.[currency];
        const nearLive = typeof liveValue === 'number' && liveValue > 0
          && findSuspiciousManualRates([{ code: currency, value: numericValue }], { [currency]: liveValue }, appConfig.terms).length === 0;
        const suspicious = nearLive ? [] : findSuspiciousManualRates(
          [{ code: currency, value: numericValue }],
          { [currency]: typeof storedValue === 'number' ? storedValue : undefined },
          appConfig.terms);
        if (suspicious.length) {
          return res.status(409).json({
            success: false, needsConfirmation: true, suspicious,
            message: suspiciousManualRatesMessage(suspicious)
          });
        }
      }

      const updatedRates = { ...existing.rates, [currency]: numericValue };
      
      const { data: updatedRows, error: updateError } = await supabase
        .from(table)
        .update({ rates: updatedRates, ...(currency === 'USD' ? { usd: numericValue } : {}) })
        .eq('id', id)
        .select('id');

      if (updateError) throw updateError;
      if (!updatedRows?.length) return res.status(404).json({ success: false, message: 'السجل غير موجود' });
      
      clearDbCache();
      
      try {
        const { data: latestRecord } = await supabase
          .from(table)
          .select('id, rates, recorded_at')
          .order('recorded_at', { ascending: false })
          .limit(1)
          .single();
          
        if (latestRecord && latestRecord.rates && String(latestRecord.id) === String(id)) {
          if (market === 'official') {
             rates.official = { ...rates.official, ...latestRecord.rates };
             rates.lastUpdated = new Date(Math.max(Date.parse(rates.lastUpdated) || 0, Date.parse(latestRecord.recorded_at))).toISOString();
             if (currency) {
               rates.lastChanged.official[currency] = latestRecord.recorded_at;
             }
          } else {
             const oldVal = rates.parallel[currency] || existing.rates?.[currency] || parseFloat(value);
             const newVal = parseFloat(value);
             rates.parallel = { ...rates.parallel, ...latestRecord.rates };
             rates.lastUpdated = new Date(Math.max(Date.parse(rates.lastUpdated) || 0, Date.parse(latestRecord.recorded_at))).toISOString();
             if (currency) {
               rates.lastChanged.parallel[currency] = latestRecord.recorded_at;
             }
             
             const term = appConfig.terms.find(t => t.id === currency);
             if (term && Math.abs(newVal - oldVal) > 0.0001) {
                broadcastRateChanges([{
                   id: currency,
                   name: term.name,
                   oldVal: oldVal,
                   newVal: newVal,
                   flag: term.flag
                }], false, 'all').catch(console.error);
             }
             await syncCheckRates("تعديل السجل");
          }
          deps.broadcastRatesUpdate(rates);
        }
      } catch (syncErr) {
        console.error("Error resyncing cache after update:", syncErr);
      }
      
      const historyUpdated = await publishHistoryCorrection();
      res.json({ success: true, historyUpdated, message: historyUpdated ? 'تم تصحيح السجل وتحديث الرسوم البيانية' : 'تم حفظ السجل؛ تعذّر تحديث الرسوم الآن، حاول تحديث البيانات لاحقًا' });
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: err.message });
      }
    }
  });

  router.delete('/records/:market/:id', async (req: express.Request, res: express.Response) => {
    const { market, id } = req.params;
    const table = market === 'official' ? 'official_rates' : 'parallel_rates';
    if (!['official', 'parallel'].includes(market)) return res.status(400).json({ success: false });
    
    if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) {
      return res.status(500).json({ success: false, message: "قاعدة البيانات غير متصلة" });
    }
    
    try {
      const { data: deletedRows, error } = await supabase
        .from(table)
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw error;
      if (!deletedRows?.length) return res.status(404).json({ success: false, message: 'السجل غير موجود' });
      
      clearDbCache();
      
      try {
        const { data: latestRecord } = await supabase
          .from(table)
          .select('rates, usd, recorded_at')
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!latestRecord) {
          // Deleted the last snapshot: do not keep serving its prices.
          if (market === 'official') rates.official = {}; else rates.parallel = {};
          deps.broadcastRatesUpdate(rates);
        } else if (latestRecord.rates) {
          const restored = { ...latestRecord.rates, ...(latestRecord.usd ? { USD: latestRecord.usd } : {}) };
          // Only currencies whose value actually reverts get the restored
          // snapshot's time; stamping every key fabricated fresh changes.
          const target = market === 'official' ? rates.official : rates.parallel;
          for (const key in restored) {
            if (target[key] !== restored[key]) {
              rates.lastChanged[market][key] = latestRecord.recorded_at;
            }
          }
          // Replace, not merge: items absent from the restored snapshot
          // were only in the deleted row and must not linger as current.
          if (market === 'official') rates.official = restored;
          else rates.parallel = restored;
          rates.lastUpdated = new Date(Math.max(Date.parse(rates.lastUpdated) || 0, Date.parse(latestRecord.recorded_at))).toISOString();
          deps.broadcastRatesUpdate(rates);
        }
      } catch (syncErr) {
        console.error("Error resyncing cache after delete:", syncErr);
      }
      
      const historyUpdated = await publishHistoryCorrection();
      res.json({ success: true, historyUpdated, message: historyUpdated ? 'تم حذف السجل وتحديث الرسوم البيانية' : 'تم حذف السجل؛ تعذّر تحديث الرسوم الآن، حاول تحديث البيانات لاحقًا' });
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: err.message });
      }
    }
  });

  // Manual Cleanup
  router.post('/cleanup', async (req: express.Request, res: express.Response) => {
    try {
      console.log(`[Admin] Manual cleanup triggered by admin session`);
      await requestWorkerMaintenance();
      if (res.headersSent || res.destroyed) return;
      res.status(202).json({ success: true, message: "أُرسلت مهمة تنظيف وأرشفة السجل إلى Worker." });
    } catch (err) {
      console.error("Manual cleanup failed:", err);
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ success: false, message: "فشل تنظيف البيانات" });
      }
    }
  });

  // Recent changes log: the durable table first. The in-memory copy only
  // holds changes Dollar itself saved since restart, so the panel showed
  // an empty/stale movement log after every deploy.
  router.get('/recent-changes', async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
      const { data, error } = await supabase.from('price_changes_log')
        .select('id, currency_code, currency_name, old_price, new_price, source, created_at')
        .order('created_at', { ascending: false }).limit(50)
        .abortSignal(AbortSignal.timeout(10000));
      if (!error && Array.isArray(data)) {
        return res.json(data.map(d => ({
          id: d.id, currencyCode: d.currency_code, currencyName: d.currency_name,
          oldPrice: d.old_price, newPrice: d.new_price, source: d.source, timestamp: d.created_at
        })));
      }
      if (!recentChangesLog.length) {
        return res.status(503).json({ success: false, error: 'تعذر قراءة سجل حركة الأسعار من قاعدة البيانات' });
      }
    }
    return res.json(recentChangesLog.slice(0, 50));
  });

  router.delete('/recent-changes', async (req: express.Request, res: express.Response) => {
    recentChangesLog.length = 0;
    if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
      const { error } = await supabase.from('price_changes_log').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      if (error) {
        console.error("Failed to clear price changes in Supabase", error);
        return res.status(502).json({ success: false, message: 'مُسح السجل المحلي، لكن تعذر مسح سجل قاعدة البيانات' });
      }
    }
    res.json({ success: true });
  });

  return router;
}

export default createAdminDatabaseRouter;
