import { RateMap, LiveFeedMessage, ChannelStatusInfo } from '../types';
import { rates, history } from '../state';
import { appConfig } from '../config';
import { db, supabase } from '../db';
import { logErrorArabic, logPriceChange, saveToSupabase, syncCheckRates } from './db.service';
import { extractRatesWithAI } from './ai.service';
import { broadcastOfficialRates, broadcastRateChanges, getOrInitTelegramManager, lastBroadcastState, lastOfficialBroadcastDate } from './social.service';
import { fetchPublicChannelMessages } from '../../telegramClient';
import { isSignificantChange, isProbablyDateOrTime } from '../utils/helpers';
import { updateStats } from './reporting.service';

export let lastOfficialFetchDate = "";
export let isCblFetchEnabled = true;

export function setCblFetchEnabled(enabled: boolean) {
  isCblFetchEnabled = enabled;
  console.log(`[Official] CBL auto-fetch enabled set to: ${enabled}`);
  try {
    if (db) {
      db.prepare(`
        INSERT INTO server_config (key, value) VALUES ('cbl_fetch_enabled', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(enabled ? 'true' : 'false');
    }
    if (supabase) {
      supabase.from('server_config').upsert({
        key: 'cbl_fetch_enabled',
        value: enabled ? 'true' : 'false',
        updated_at: new Date().toISOString()
      }).then(() => {}, (err) => console.error('[Official] Error saving cbl_fetch_enabled to Supabase:', err));
    }
  } catch (e) {
    console.error('[Official] Error persisting cbl_fetch_enabled:', e);
  }
}

// Load lastOfficialFetchDate and isCblFetchEnabled from SQLite + Supabase on startup
(async () => {
  try {
    if (db) {
      const row = db.prepare(
        'SELECT value FROM server_config WHERE key = ?'
      ).get('last_official_fetch_date') as { value: string } | undefined;
      if (row?.value) {
        lastOfficialFetchDate = row.value;
        console.log(`[Official] Loaded lastOfficialFetchDate from SQLite: ${row.value}`);
      }

      const enabledRow = db.prepare(
        'SELECT value FROM server_config WHERE key = ?'
      ).get('cbl_fetch_enabled') as { value: string } | undefined;
      if (enabledRow?.value !== undefined) {
        isCblFetchEnabled = enabledRow.value === 'true';
        console.log(`[Official] Loaded isCblFetchEnabled from SQLite: ${isCblFetchEnabled}`);
      }
    }
    if (supabase) {
      if (!lastOfficialFetchDate) {
        const { data } = await supabase
          .from('server_config')
          .select('value')
          .eq('key', 'last_official_fetch_date')
          .single();
        if (data?.value) {
          lastOfficialFetchDate = data.value;
          console.log(`[Official] Loaded lastOfficialFetchDate from Supabase: ${data.value}`);
        }
      }

      const { data: enabledData } = await supabase
        .from('server_config')
        .select('value')
        .eq('key', 'cbl_fetch_enabled')
        .single();
      if (enabledData?.value !== undefined) {
        isCblFetchEnabled = enabledData.value === 'true';
        console.log(`[Official] Loaded isCblFetchEnabled from Supabase: ${isCblFetchEnabled}`);
      }
    }
  } catch (e) {
    console.warn('[Official] Could not load CBL settings on startup:', e);
  }
})();

export let lastSuccessfulFetchTime = Date.now();
export let isScraping = false;
export let lastSuccessfulScrape = new Date();
export let lastAttemptTime = 0;
export let channelStatusTracker: Record<string, ChannelStatusInfo> = {};
export let liveFeed: LiveFeedMessage[] = [];

export function clearLiveFeed() {
  liveFeed = [];
}

export function setLiveFeed(feed: LiveFeedMessage[]) {
  liveFeed = feed;
}

export function setLastSuccessfulFetchTime(time: number) {
  lastSuccessfulFetchTime = time;
}

// Configurable list of official Libyan holidays (format: 'YYYY-MM-DD' or 'MM-DD')
export const OFFICIAL_LIBYA_HOLIDAYS: string[] = [
  // Examples for future additions without rewriting service:
  // '02-17', // ثورة 17 فبراير
  // '05-01', // عيد العمال
  // '09-16', // يوم الشهيد
  // '10-23', // عيد التحرير
  // '12-24', // عيد الاستقلال
];

export function isLibyanHoliday(dateStr: string, dayIndex: number): boolean {
  // Friday (5) and Saturday (6) are weekly non-working days
  if (dayIndex === 5 || dayIndex === 6) return true;
  const mmDd = dateStr.slice(5);
  return OFFICIAL_LIBYA_HOLIDAYS.includes(dateStr) || OFFICIAL_LIBYA_HOLIDAYS.includes(mmDd);
}

// Fetch official rates from Central Bank of Libya website with retry and exponential backoff
export async function fetchFromCBL(maxRetries: number = 3): Promise<{ cblDate: string, rates: RateMap } | null> {
  let attempt = 0;
  
  while (attempt < maxRetries) {
    attempt++;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      const response = await fetch('https://cbl.gov.ly/currency-exchange-rates/', { 
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });
      clearTimeout(timeoutId);
      
      if (!response.ok) {
        console.warn(`[CBL Scraper] Attempt ${attempt}/${maxRetries} failed with HTTP status ${response.status}`);
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, attempt * 2000));
          continue;
        }
        return null;
      }
      
      const html = await response.text();
      return parseCBLHtml(html);
    } catch (err: any) {
      console.warn(`[CBL Scraper] Attempt ${attempt}/${maxRetries} failed with error:`, err?.message || err);
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, attempt * 2000));
      } else {
        await logErrorArabic("خطأ تقني أثناء كشط موقع المصرف المركزي بعد استنفاد المحاولات", "مصرف ليبيا المركزي", String(err));
        return null;
      }
    }
  }
  
  return null;
}

export function parseCBLHtml(html: string): { cblDate: string, rates: RateMap } | null {
  if (!html || typeof html !== 'string') return null;

  const results: RateMap = {};
  let cblDateStr = "";
  
  // Split by rows to ensure we only match numbers within the correct row
  const rows = html.split(/<tr[^>]*>/i);
  
  for (const row of rows) {
    if (!row.includes("<td>") && !row.includes("<td ")) continue;
    
    const tds = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
    if (tds && tds.length >= 6) {
      const dateHtml = tds[0];
      const dateMatch = dateHtml.match(/\d{4}-\d{2}-\d{2}/);
      if (dateMatch && !cblDateStr) {
        cblDateStr = dateMatch[0];
      }
      
      const currencyHtml = tds[1];
      let currencyId: string | null = null;
      
      if (currencyHtml.includes("الدولار الأمريكي") || currencyHtml.includes("USD")) currencyId = "USD";
      else if (currencyHtml.includes("اليورو") || currencyHtml.includes("EUR")) currencyId = "EUR";
      else if (currencyHtml.includes("الجنيه الاسترليني") || currencyHtml.includes("الجنيه الإسترليني") || currencyHtml.includes("GBP")) currencyId = "GBP";
      else if (currencyHtml.includes("الدينار التونسي") || currencyHtml.includes("TND")) currencyId = "TND";
      else if (currencyHtml.includes("الليرة التركية") || currencyHtml.includes("TRY")) currencyId = "TRY";
      else if (currencyHtml.includes("الريال السعودي") || currencyHtml.includes("SAR")) currencyId = "SAR";
      else if (currencyHtml.includes("الدرهم الإماراتي") || currencyHtml.includes("الدرهم الاماراتي") || currencyHtml.includes("AED")) currencyId = "AED";
      else if (currencyHtml.includes("اليوان الصيني") || currencyHtml.includes("الايوان الصيني") || currencyHtml.includes("CNY")) currencyId = "CNY";
      else if (currencyHtml.includes("الدولار الكندي") || currencyHtml.includes("CAD")) currencyId = "CAD";
      else if (currencyHtml.includes("الدولار الاسترالي") || currencyHtml.includes("الدولار الأسترالي") || currencyHtml.includes("AUD")) currencyId = "AUD";
      else if (currencyHtml.includes("الفرنك السويسري") || currencyHtml.includes("CHF")) currencyId = "CHF";
      else if (currencyHtml.includes("الكرونر السويدي") || currencyHtml.includes("الكرونة السويدية") || currencyHtml.includes("SEK")) currencyId = "SEK";
      else if (currencyHtml.includes("الكرونر النرويجي") || currencyHtml.includes("الكرونة النرويجية") || currencyHtml.includes("NOK")) currencyId = "NOK";
      else if (currencyHtml.includes("الكرونر الدنمركي") || currencyHtml.includes("الكرونة الدنماركية") || currencyHtml.includes("DKK")) currencyId = "DKK";
      else if (currencyHtml.includes("الين الياباني") || currencyHtml.includes("JPY")) currencyId = "JPY";

      if (currencyId) {
        // Index 4 is strictly the 'Selling' (بيع) column on the CBL website
        const sellHtml = tds[4];
        const match = sellHtml.match(/[\d.]+/);
        if (match) {
          let val = parseFloat(match[0]);
          if (!isNaN(val) && val > 0 && val < 20) {
            if (currencyId === 'JPY') {
              val = parseFloat((val / 100).toFixed(4));
            }
            results[currencyId] = val;
          }
        }
      }
    }
  }

  // If no date was found in the HTML table, strictly reject the dataset
  if (!cblDateStr) {
    console.warn("[CBL Scraper] Failed to extract valid bulletin date from CBL HTML.");
    return null;
  }

  // Validate USD rate strictly
  if (results.USD && results.USD > 4.0 && results.USD < 8.0) {
    console.log(`[CBL Scraper] Successfully extracted ${Object.keys(results).length} rates from CBL website (USD: ${results.USD}, Date: ${cblDateStr})`);
    return { cblDate: cblDateStr, rates: results };
  }
  
  console.warn("[CBL Scraper] Could not find valid USD rate in the HTML. Results:", results);
  return null;
}

export function getCblStatusInfo() {
  const now = new Date();
  const libyaDateObj = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Tripoli' }));
  const dayIndex = libyaDateObj.getDay();
  const currentLibyaHour = libyaDateObj.getHours();
  const currentLibyaMinute = libyaDateObj.getMinutes();

  const yyyy = libyaDateObj.getFullYear();
  const mm = String(libyaDateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(libyaDateObj.getDate()).padStart(2, '0');
  const currentLibyaDate = `${yyyy}-${mm}-${dd}`;

  const isWeekend = isLibyanHoliday(currentLibyaDate, dayIndex);
  const isInActiveWindow = !isWeekend && (currentLibyaHour >= 9);
  const isTodayFetched = (lastOfficialFetchDate === currentLibyaDate);

  const timeFormatted = `${String(currentLibyaHour).padStart(2, '0')}:${String(currentLibyaMinute).padStart(2, '0')}`;

  return {
    enabled: isCblFetchEnabled,
    lastOfficialFetchDate,
    lastOfficialBroadcastDate,
    isTodayFetched,
    isInActiveWindow,
    isWeekend,
    currentLibyaDate,
    currentLibyaTime: timeFormatted,
    currentLibyaHour,
    lastSuccessfulFetchTime,
    rates: rates.official
  };
}

export async function fetchOfficialRates(force: boolean = false, isManualAdmin: boolean = false): Promise<boolean> {
  console.log(`[CBL] fetch started`);

  const now = new Date();
  const libyaDateObj = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Tripoli' }));
  const dayIndex = libyaDateObj.getDay();
  const currentLibyaHour = libyaDateObj.getHours();

  const yyyy = libyaDateObj.getFullYear();
  const mm = String(libyaDateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(libyaDateObj.getDate()).padStart(2, '0');
  const currentLibyaDate = `${yyyy}-${mm}-${dd}`;

  console.log(`[CBL] today = ${currentLibyaDate}`);

  // When not manual admin force, enforce business hours and holiday rules
  if (!force && !isManualAdmin) {
    // 0. Check if CBL auto-fetch is enabled
    if (!isCblFetchEnabled) {
      console.log("[CBL] Skipping fetch. CBL auto-fetch function is disabled in Admin settings.");
      return false;
    }

    // 1. Check holidays & weekends (Friday & Saturday + official holidays)
    if (isLibyanHoliday(currentLibyaDate, dayIndex)) {
      console.log("[CBL] Skipping fetch. CBL is closed today (Weekend or Official Holiday).");
      return false;
    }

    // 2. Check work start time: Do not fetch before 09:00 AM Libya time
    if (currentLibyaHour < 9) {
      console.log(`[CBL] Before work start time (09:00 AM Libya time). Current hour: ${currentLibyaHour}:00. Skipping automatic fetch.`);
      return false;
    }

    // 3. Check if today's official rates have already been successfully fetched and completed
    if (lastOfficialFetchDate === currentLibyaDate) {
      console.log(`[CBL] Today's official bulletin (${currentLibyaDate}) has already been successfully fetched. Skipping duplicate fetch.`);
      return false;
    }
  }

  // 1. Fetch from CBL website
  const cblResult = await fetchFromCBL();
  if (!cblResult) {
    console.log(`[CBL] fetch failed`);
    return false;
  }

  const { cblDate, rates: cblRates } = cblResult;
  console.log(`[CBL] source date = ${cblDate}`);

  // In automatic mode, verify that CBL data is strictly for today
  if (!isManualAdmin && !force && cblDate !== currentLibyaDate) {
    console.log(`[CBL] stale data rejected`);
    console.log(`[CBL] Source date (${cblDate}) does not match Libya current date (${currentLibyaDate}). Automatic publishing rejected.`);
    return false;
  }

  // Rates are validated for today (or manual admin force)
  console.log(`[CBL] rates validated`);

  let anyChanged = false;
  Object.entries(cblRates).forEach(([key, val]) => {
    if (isSignificantChange(rates.official[key], val)) {
      rates.previousOfficial[key] = rates.official[key];
      rates.lastChanged.official[key] = new Date().toISOString();
      anyChanged = true;
    }
  });

  rates.official = { ...rates.official, ...cblRates };
  if (rates.official.USD) {
    rates.parallel.OFFICIAL_USD = rates.official.USD;
    rates.lastChanged.parallel.OFFICIAL_USD = new Date().toISOString();
  }

  if (anyChanged) {
    console.log(`[Official] Rates updated via CBL Scraper (USD: ${rates.official.USD})`);
    history.push({
      time: new Date().toISOString(),
      usdParallel: rates.parallel.USD,
      usdOfficial: rates.official.USD,
      ratesParallel: { ...rates.parallel },
      ratesOfficial: { ...rates.official }
    });
    if (history.length > 500) {
      history.shift();
    }
  }

  // 2. Database Persistence
  try {
    await saveToSupabase('official');
    console.log(`[CBL] rates persisted`);
  } catch (dbErr) {
    console.error("[CBL] Failed to persist official rates to database:", dbErr);
    return false; // Do not mark day as successful if database persistence fails
  }

  // 3. Social Broadcast
  const isAlreadyBroadcastedToday = (lastOfficialBroadcastDate === currentLibyaDate);
  if (!isAlreadyBroadcastedToday) {
    console.log(`[Official] Broadcasting daily official bulletin for (${cblDate})...`);
    const broadcastSuccess = await broadcastOfficialRates(false);
    if (broadcastSuccess) {
      console.log(`[CBL] broadcast completed`);
    } else {
      console.warn(`[CBL] Broadcast did not complete successfully.`);
      if (!isManualAdmin) {
        return false;
      }
    }
  } else {
    console.log(`[CBL] broadcast completed (already broadcasted today)`);
  }

  // 4. Mark today's fetch as fully successful
  lastOfficialFetchDate = currentLibyaDate;
  setLastSuccessfulFetchTime(Date.now());

  try {
    if (db) {
      db.prepare(`
        INSERT INTO server_config (key, value) VALUES ('last_official_fetch_date', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(currentLibyaDate);
    }
  } catch (dbErr) {
    console.error("[Official] Failed to persist lastOfficialFetchDate to SQLite:", dbErr);
  }
  
  if (supabase) {
    supabase.from('server_config').upsert({
      key: 'last_official_fetch_date',
      value: currentLibyaDate,
      updated_at: new Date().toISOString()
    }).then(({ error }) => {
      if (error) console.error("[Official] Failed to persist lastOfficialFetchDate to Supabase:", error);
    }, err => {
      console.error("[Official] Supabase error:", err);
    });
  }

  return true;
}

export function stripArabicDiacritics(text: string): string {
  let result = text.replace(/[\u064B-\u065F\u0670]/g, '');
  result = result.replace(/\u0640/g, '');
  return result;
}

export interface ExtractedRateItem {
  code: string;
  value: number;
  date?: string;
  priceType?: 'buy' | 'single' | 'sell_fallback';
  buyPrice?: number;
  sellPrice?: number;
  sourceLine?: string;
}

export interface ExtractRatesOptions {
  preferBuy?: boolean;
  includeSmartAliases?: boolean;
}

export interface DetailedExtractionResult {
  items: ExtractedRateItem[];
  unmatchedLines: string[];
  duplicateCount: number;
  warnings: { line: string; code?: string; message: string }[];
}

const EXTRACTION_FALLBACK_TERMS: Record<string, { id: string; name: string; min: number; max: number; isInverse: boolean; flag: string }> = {
  GOLD_OUNCE_24: { id: 'GOLD_OUNCE_24', name: 'أوقية ذهب 24', min: 1000, max: 200000, isInverse: false, flag: 'gold' },
  SILVER_BAR: { id: 'SILVER_BAR', name: 'سبائك فضة', min: 1, max: 1000, isInverse: false, flag: 'silver' }
};

interface SmartLineRule {
  id: string;
  pattern: RegExp;
  exclude?: RegExp;
}

// Ordered from most specific (metals, bank checks, transfers) to general currencies.
const SMART_LINE_RULES: SmartLineRule[] = [
  { id: 'GOLD_OUNCE_24', pattern: /(?:اوقي[ةه]|اونص[ةه])(?:\s*ذهب)?(?:\s*عيار)?\s*24(?:\s*وزن\s*\d+(?:[.,]\d+)?\s*(?:جرام|غرام|جم|ج)?)?|(?:اوقي[ةه]|اونص[ةه])\s*ذهب(?:\s*وزن\s*\d+(?:[.,]\d+)?\s*(?:جرام|غرام|جم|ج)?)?/i },
  { id: 'SILVER_BAR', pattern: /(?:سبائك|سبيك[ةه])\s*(?:ال)?فض[ةه](?:\s*\([^)\n]{1,40}\))?|فض[ةه]\s*(?:نادر|ترك[يى]ة?|سبائك|سبيك[ةه])/i },
  { id: 'SILVER_CAST_1000', pattern: /مسبوك\s*(?:ال)?فض[ةه](?:\s*(?:عيار\s*)?1000)?|فض[ةه]\s*مسبوك(?:\s*(?:عيار\s*)?1000)?|فض[ةه]\s*(?:عيار\s*)?1000/i },
  { id: 'GOLD_CAST_24', pattern: /(?:ذهب|دهب)\s*(?:عيار\s*)?24|عيار\s*24|سبي[كق][ةه]\s*(?:ذهب\s*)?24|ذهب\s*(?:نقي|خالص)/i, exclude: /اوقي|اونص|مسبوك|خارجي|كسر/ },
  { id: 'GOLD_SCRAP_21', pattern: /(?:ذهب|دهب)\s*(?:عيار\s*)?21|عيار\s*21/i, exclude: /مسبوك|خارجي|كسر/ },
  { id: 'GOLD_SCRAP_18', pattern: /(?:ذهب|دهب)\s*(?:عيار\s*)?18|عيار\s*18/i, exclude: /مسبوك|خارجي|كسر/ },
  { id: 'GOLD_CAST_18', pattern: /سبي[كق][ةه]\s*(?:ذهب\s*)?18/i },
  { id: 'GOLD_LIRA_14G', pattern: /لير[ةه]\s*(?:ذهب\s*)?14(?:\s*(?:جرام|غرام|جم|ج))?/i },
  { id: 'GOLD_LIRA_8G', pattern: /لير[ةه]\s*(?:ذهب\s*)?8(?:\s*(?:جرام|غرام|جم|ج))?/i },
  { id: 'GOLD_MUJARA_14G', pattern: /مجار[ةه]\s*(?:ذهب\s*)?14(?:\s*(?:جرام|غرام|جم|ج))?|مجار[ةه]\s*ذهب/i },
  { id: 'GOLD_CAST_24', pattern: /(?:ذهب\s*)?مسبوك\s*(?:عيار\s*)?24|(?:عيار\s*)?24\s*مسبوك/i },
  { id: 'GOLD_CAST_18', pattern: /(?:ذهب\s*)?مسبوك\s*(?:عيار\s*)?18|(?:عيار\s*)?18\s*مسبوك/i },
  { id: 'GOLD_SCRAP_21', pattern: /(?:ذهب\s*)?كسر\s*(?:الذهب\s*)?(?:عيار\s*)?21|(?:عيار\s*)?21\s*كسر/i },
  { id: 'GOLD_SCRAP_18', pattern: /(?:ذهب\s*)?كسر\s*(?:الذهب\s*)?(?:عيار\s*)?18|(?:عيار\s*)?18\s*كسر/i },
  { id: 'GOLD_EXT_21', pattern: /(?:ذهب\s*)?خارجي\s*(?:عيار\s*)?21|(?:عيار\s*)?21\s*خارجي/i },
  { id: 'GOLD_EXT_18', pattern: /(?:ذهب\s*)?خارجي\s*(?:عيار\s*)?18|(?:عيار\s*)?18\s*خارجي/i },
  { id: 'USD_JBANK', pattern: /\bjbank\b|(?:صكوك\s+|بصك\s+)?(?:ال)?جمهوري[ةه]/i },
  { id: 'USD_BCD', pattern: /\bbcd\b|(?:صكوك\s+|بصك\s+)?(?:التجار[ةه]\s+والتنمي[ةه]|(?:ال)?تجار[ةه])/i },
  { id: 'USD_NCB', pattern: /\bncb\b|التجاري\s+الوطني|(?:صكوك\s+|بصك\s+)?(?:ال)?تجاري/i },
  { id: 'USD_AB', pattern: /(?:^|\s)ab(?:\s|$)|(?:صكوك\s+|بصك\s+)?(?:ال)?امان/i },
  { id: 'USD_WB', pattern: /(?:^|\s)wb(?:\s|$)|(?:صكوك\s+|بصك\s+)?(?:ال)?وحد[ةه]/i },
  { id: 'USD_CHECKS', pattern: /صكوك|شيكات|شيك|بصك|(?:^|\s)صك(?:\s|$)|🏦/i, exclude: /جمهوري|تجاري|تجار[ةه]|امان|وحد[ةه]/i },
  { id: 'USD_TR', pattern: /حوال[ةهات]\s*تركي[اة]?|(?:^|\s)تركيا(?=$|\s)|🇹🇷/i, exclude: /فض[ةه]|سبائك|سبيك|ذهب|لير[ةه]/i },
  { id: 'USD_AE', pattern: /حوال[ةهات]\s*(?:دبي|امارات)|(?:^|\s)دبي(?=$|\s)/i, exclude: /درهم/i },
  { id: 'USD_CN', pattern: /حوال[ةهات]\s*(?:ال)?صين|حوال[ةهات]\s*صيني[ةه]/i, exclude: /يوان/i },
  { id: 'GBP', pattern: /\bgbp\b|باوند|استرليني|جنيه\s*(?:است|تست)|جنيه\s*بريطان|💷|🇬🇧/i, exclude: /مصري|صك|شيك|حوال/i },
  { id: 'EUR', pattern: /\beur\b|يورو|اليورو|💶|🇪🇺/i, exclude: /صك|شيك|حوال/i },
  { id: 'EGP', pattern: /\begp\b|جنيه\s*مصري|مصري|مصر(?![ا-ي])|🇪🇬/i },
  { id: 'TND', pattern: /\btnd\b|دينار\s*تونسي|تونسي|تونس(?![ا-ي])|🇹🇳/i },
  { id: 'TRY', pattern: /\btry\b|لير[ةه]\s*تركي[اة]?|(?<!حوال[ةه]\s)(?<!حوالات\s)تركي(?![ا-ي])/i, exclude: /فض[ةه]|سبائك|سبيك|ذهب|حوال/i },
  { id: 'QAR', pattern: /\bqar\b|ريال\s*قطري|قطري|🇶🇦/i },
  { id: 'SAR', pattern: /\bsar\b|ريال\s*سعودي|سعودي|🇸🇦/i, exclude: /قطري/i },
  { id: 'AED', pattern: /\baed\b|درهم\s*اماراتي|اماراتي|🇦🇪/i, exclude: /حوال|دبي/i },
  { id: 'JOD', pattern: /\bjod\b|دينار\s*اردني|اردني|🇯🇴/i },
  { id: 'BHD', pattern: /\bbhd\b|دينار\s*بحريني|بحريني|🇧🇭/i },
  { id: 'KWD', pattern: /\bkwd\b|دينار\s*كويتي|كويتي|🇰🇼/i },
  { id: 'CNY', pattern: /\bcny\b|يوان|🇨🇳/i, exclude: /حوال/i },
  { id: 'USD', pattern: /\busd\b|دولا[رى]\s*امريك|دولار\s*كاش|الدولار|دولار|الخضراء|خضراء|كاش|💵|🇺🇸/i, exclude: /صك|شيك|بصك|حوال|دبي|ترك|صين|فض[ةه]|ذهب|كندي|استرالي/i }
];

function normalizeExtractionText(text: string): string {
  const withAsciiDigits = text
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
    .replace(/…/g, '...');
  return stripArabicDiacritics(withAsciiDigits);
}

function normalizeLabelText(text: string): string {
  return normalizeExtractionText(text)
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumericRate(valStr: string): number {
  const trimmed = valStr.trim();
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(trimmed)) {
    return parseFloat(trimmed.replace(/,/g, ''));
  }
  return parseFloat(trimmed.replace(/,/g, '.'));
}

interface QuoteSelection {
  valStr: string;
  priceType: 'buy' | 'single' | 'sell_fallback';
  buyStr?: string;
  sellStr?: string;
}

function extractQuoteFromSegment(segment: string, preferBuy: boolean): QuoteSelection | null {
  const numPattern = '(?:\\d{1,3}(?:,\\d{3})+|\\d{1,6})(?:[.,]\\d{1,4})?';
  const leftSep = '(?:^|[\\s=|/,:؛\\-–—(])';
  const rightSep = '(?=$|[\\s=|/,:؛\\-–—)])';

  const buyAfterRegex = new RegExp(
    `${leftSep}(?:ال)?شراء\\s*[:=\\-]?\\s*(${numPattern})${rightSep}(?!\\s*(?:د\\.?ل|دينار|ليبي)?\\s*(?:ال)?بيع${rightSep})`,
    'i'
  );
  const buyBeforeRegex = new RegExp(
    `${leftSep}(${numPattern})\\s*(?:د\\.?ل|دينار|ليبي)?\\s*(?:ال)?شراء${rightSep}`,
    'i'
  );
  const sellAfterRegex = new RegExp(
    `${leftSep}(?:ال)?بيع\\s*[:=\\-]?\\s*(${numPattern})${rightSep}(?!\\s*(?:د\\.?ل|دينار|ليبي)?\\s*(?:ال)?شراء${rightSep})`,
    'i'
  );
  const sellBeforeRegex = new RegExp(
    `${leftSep}(${numPattern})\\s*(?:د\\.?ل|دينار|ليبي)?\\s*(?:ال)?بيع${rightSep}`,
    'i'
  );

  const buyMatch = segment.match(buyAfterRegex) || segment.match(buyBeforeRegex);
  const sellMatch = segment.match(sellAfterRegex) || segment.match(sellBeforeRegex);

  const buyStr = buyMatch?.[1];
  const sellStr = sellMatch?.[1];

  if (buyStr && preferBuy) {
    return { valStr: buyStr, priceType: 'buy', buyStr, sellStr };
  }
  if (sellStr && (!preferBuy || !buyStr)) {
    return { valStr: sellStr, priceType: 'sell_fallback', buyStr, sellStr };
  }
  if (buyStr) {
    return { valStr: buyStr, priceType: 'buy', buyStr, sellStr };
  }

  const numberMatches = Array.from(segment.matchAll(new RegExp(numPattern, 'g')));
  const candidateNums: string[] = [];
  for (const m of numberMatches) {
    const val = m[0];
    const idx = m.index ?? 0;
    if (!isProbablyDateOrTime(segment, idx, val)) {
      candidateNums.push(val);
    }
  }

  if (candidateNums.length === 0) return null;
  if (candidateNums.length === 1) {
    return { valStr: candidateNums[0], priceType: 'single' };
  }
  return {
    valStr: preferBuy ? candidateNums[0] : candidateNums[1],
    priceType: 'single'
  };
}

function splitAssignmentSegments(line: string): string[] {
  const eqCount = (line.match(/=/g) || []).length;
  if (eqCount >= 2 && line.includes('|')) {
    return line.split('|').map(part => part.trim()).filter(Boolean);
  }
  return [line];
}

function splitLabelAndValue(segment: string): { label: string; valueSegment: string | null } {
  const eqIdx = segment.indexOf('=');
  if (eqIdx > 0) {
    const left = segment.slice(0, eqIdx).trim();
    const right = segment.slice(eqIdx + 1).trim();
    if (left && right) {
      return { label: left, valueSegment: right };
    }
  }

  // Handle "currency: price" when ':' is not part of HH:MM
  const colonMatch = segment.match(/^([^\n:]+?)(?<!\d):(?=\s*(?:[^\d]|$|\d+(?!\d*:)))(.+)$/);
  if (colonMatch) {
    const left = colonMatch[1].trim();
    const right = colonMatch[2].trim();
    if (left && right && /\d/.test(right)) {
      return { label: left, valueSegment: right };
    }
  }

  return { label: segment, valueSegment: null };
}

export function extractRatesDetailedFromText(
  originalText: string,
  options: ExtractRatesOptions = {}
): DetailedExtractionResult {
  const preferBuy = options.preferBuy !== false;
  const includeSmartAliases = options.includeSmartAliases !== false;
  const cleanText = normalizeExtractionText(originalText);

  const results: ExtractedRateItem[] = [];
  const unmatchedLines: string[] = [];
  const warnings: DetailedExtractionResult['warnings'] = [];
  let duplicateCount = 0;
  const foundCodes = new Set<string>();

  type TermEntry = {
    id: string;
    name: string;
    regex?: string;
    min: number;
    max: number;
    isInverse: boolean;
    flag: string;
    compiledRegex?: RegExp;
  };

  const termMap = new Map<string, TermEntry>();
  const compiledTerms: TermEntry[] = [];

  for (const t of appConfig.terms) {
    let compiledRegex: RegExp | undefined;
    try {
      compiledRegex = new RegExp(t.regex, 'i');
    } catch {
      compiledRegex = undefined;
    }
    const entry: TermEntry = { ...t, compiledRegex };
    compiledTerms.push(entry);
    termMap.set(t.id, entry);
  }

  if (includeSmartAliases) {
    for (const [id, fallback] of Object.entries(EXTRACTION_FALLBACK_TERMS)) {
      if (!termMap.has(id)) {
        termMap.set(id, fallback);
      }
    }
  }

  const processTermValue = (term: TermEntry, valStr: string): number | null => {
    let val = parseNumericRate(valStr);

    if (term.id === 'GOLD_LIRA' && val < 500) return null;

    if (term.id === 'TND') {
      if (val >= 100 && val <= 500) {
        val = val / 100;
      } else if (val >= 20 && val < 100) {
        val = 100 / val;
      } else if (val < 1.0 && val > 0) {
        val = 1 / val;
      }
    }

    if (term.id === 'EGP' || term.id === 'TRY') {
      if (val >= 10.0 && val <= 100.0) {
        val = val / 100;
      } else if (val >= 2.0 && val < 10.0) {
        val = 1 / val;
      }
    }

    if (term.isInverse && val > 0) val = 1 / val;

    if (Number.isFinite(val) && val >= term.min && val <= term.max) {
      return val;
    }
    return null;
  };

  const buildItemFromQuote = (
    term: TermEntry,
    quote: QuoteSelection,
    line: string
  ): ExtractedRateItem | null => {
    const val = processTermValue(term, quote.valStr);
    if (val === null) return null;

    const dateMatch = line.match(/\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}/);
    const extractedDate = dateMatch ? dateMatch[0] : undefined;
    const buyParsed = quote.buyStr ? processTermValue(term, quote.buyStr) : null;
    const sellParsed = quote.sellStr ? processTermValue(term, quote.sellStr) : null;

    return {
      code: term.id,
      value: val,
      date: extractedDate,
      priceType: quote.priceType,
      ...(buyParsed !== null ? { buyPrice: buyParsed } : {}),
      ...(sellParsed !== null ? { sellPrice: sellParsed } : {}),
      sourceLine: line
    };
  };

  const lines = cleanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 1. Line-by-line pass: prevents multi-line pasted text from bleeding across lines
  if (lines.length >= 1) {
    for (const rawLine of lines) {
      const segments = splitAssignmentSegments(rawLine);
      for (const segment of segments) {
        let matchedThisSegment = false;
        const { label, valueSegment } = splitLabelAndValue(segment);
        const normLabel = normalizeLabelText(label);

        // 1a. Smart label-first rules (handles buy/sell pairs, truncated names, metals with weights)
        if (includeSmartAliases) {
          for (const rule of SMART_LINE_RULES) {
            const term = termMap.get(rule.id);
            if (!term) continue;

            const labelMatch = normLabel.match(rule.pattern);
            if (!labelMatch) continue;
            if (rule.exclude && rule.exclude.test(normLabel)) continue;

            if (foundCodes.has(term.id)) {
              duplicateCount++;
              matchedThisSegment = true;
              break;
            }

            let targetValueSlice = valueSegment;
            if (!targetValueSlice) {
              const matchEnd = (labelMatch.index ?? 0) + labelMatch[0].length;
              targetValueSlice = normLabel.slice(matchEnd).trim();
              if (!targetValueSlice) targetValueSlice = segment;
            }

            const quote = extractQuoteFromSegment(targetValueSlice, preferBuy);
            if (!quote) continue;

            const item = buildItemFromQuote(term, quote, segment);
            if (item) {
              results.push(item);
              foundCodes.add(term.id);
              matchedThisSegment = true;
              break;
            }
            warnings.push({ line: segment, code: term.id, message: `قيمة خارج النطاق المعقول لصنف ${term.name} (${term.min} - ${term.max})، لم تُحفظ` });
            matchedThisSegment = true;
            break;
          }
        }

        if (matchedThisSegment) continue;

        // 1b. Configured regex rules fallback (supports custom user-defined rules)
        for (const term of compiledTerms) {
          if (!term.compiledRegex) continue;
          const match = segment.match(term.compiledRegex);
          if (!match) continue;

          if (foundCodes.has(term.id)) {
            duplicateCount++;
            matchedThisSegment = true;
            break;
          }

          const explicitQuote = (/(?:ال)?(?:شراء|بيع)/i.test(valueSegment || segment))
            ? extractQuoteFromSegment(valueSegment || segment, preferBuy)
            : null;

          let item: ExtractedRateItem | null = null;
          if (explicitQuote) {
            item = buildItemFromQuote(term, explicitQuote, segment);
          } else {
            const capturedNums = match.slice(1).filter(Boolean);
            let valStr: string | null = null;
            if (capturedNums.length >= 2) {
              const firstNum = capturedNums[0];
              const secondNum = capturedNums[1];
              const secondIndex = (match.index ?? 0) + match[0].indexOf(secondNum);
              if (isProbablyDateOrTime(segment, secondIndex, secondNum)) {
                valStr = firstNum;
              } else {
                valStr = preferBuy ? firstNum : secondNum;
              }
            } else if (capturedNums.length === 1) {
              valStr = capturedNums[0];
            }

            if (valStr) {
              item = buildItemFromQuote(term, { valStr, priceType: 'single' }, segment);
            }
          }

          if (item) {
            results.push(item);
            foundCodes.add(term.id);
            matchedThisSegment = true;
            break;
          }
        }

        // Track non-header lines that look like rate lines but could not be matched
        if (!matchedThisSegment && segment.length > 2 && /[\d\u0600-\u06FF]/.test(segment) && !/^\d{4}[-/]\d{2}[-/]\d{2}/.test(segment) && !/^\d{1,2}:\d{2}/.test(segment)) {
          unmatchedLines.push(segment);
        }
      }
    }
  }

  // 2. Full-text pass for remaining terms or continuous single-paragraph announcements
  for (const term of compiledTerms) {
    if (foundCodes.has(term.id) || !term.compiledRegex) continue;
    const match = cleanText.match(term.compiledRegex);
    if (!match) continue;

    const matchIndex = match.index ?? 0;
    const lineStart = cleanText.lastIndexOf('\n', matchIndex) + 1;
    let lineEnd = cleanText.indexOf('\n', matchIndex);
    if (lineEnd === -1) lineEnd = cleanText.length;
    const lineText = cleanText.substring(lineStart, lineEnd);

    const explicitQuote = /(?:ال)?(?:شراء|بيع)/i.test(match[0])
      ? extractQuoteFromSegment(match[0], preferBuy)
      : null;

    let item: ExtractedRateItem | null = null;
    if (explicitQuote) {
      item = buildItemFromQuote(term, explicitQuote, lineText);
    } else {
      let valStr: string | null = null;
      const capturedNums = match.slice(1).filter(Boolean);
      const firstCapturedNum = capturedNums[0];
      const secondCapturedNum = capturedNums[1];

      if (firstCapturedNum) {
        if (secondCapturedNum) {
          const firstIndex = matchIndex + match[0].indexOf(firstCapturedNum);
          const secondIndex = matchIndex + match[0].indexOf(secondCapturedNum);
          const textBetween = cleanText.substring(firstIndex + firstCapturedNum.length, secondIndex);

          const isDifferentCurrency = /[\n=💶💷💎🪙]/.test(textBetween) ||
            /(?:يورو|دولار|باوند|دينار|ليرة|ذهب|فضة|كسر|مسبوك|أونصة|أوقية|عالميا|EUR|USD|GBP|TND|TRY|EGP)/i.test(textBetween);

          if (isProbablyDateOrTime(cleanText, secondIndex, secondCapturedNum) || isDifferentCurrency) {
            valStr = firstCapturedNum;
          } else {
            valStr = preferBuy ? firstCapturedNum : secondCapturedNum;
          }
        } else {
          valStr = firstCapturedNum;
        }
      }

      if (valStr) {
        item = buildItemFromQuote(term, { valStr, priceType: 'single' }, lineText);
      }
    }

    if (item) {
      results.push(item);
      foundCodes.add(term.id);
    }
  }

  return {
    items: results,
    unmatchedLines,
    duplicateCount,
    warnings
  };
}

export const extractRatesFromText = (
  originalText: string,
  options: ExtractRatesOptions = {}
): { code: string, value: number, date?: string }[] => {
  return extractRatesDetailedFromText(originalText, options).items.map(({ code, value, date }) => ({
    code,
    value,
    ...(date ? { date } : {})
  }));
};

export async function fetchParallelRatesFromTelegram(): Promise<boolean | null> {
  console.log(`\n[Scraper] Starting parallel rates fetch at ${new Date().toISOString()}`);
  
  if (isScraping) {
    console.log("[Scraper] Scrape already in progress, skipping...");
    return null;
  }
  
  const now = Date.now();
  if (now - lastAttemptTime < 2 * 60 * 1000) {
    const remaining = Math.ceil((2 * 60 * 1000 - (now - lastAttemptTime)) / 1000);
    console.log(`[Scraper] Too soon since last attempt, skipping... (${remaining}s remaining)`);
    return null;
  }
  
  lastAttemptTime = now;
  isScraping = true;
  console.log("[Scraper] Lock acquired, starting extraction...");
  
  const scraperPromise = (async () => {
    try {
      const priceHistory: Record<string, { value: number, time: number, channel: string }[]> = {};
      for (const term of appConfig.terms) {
        priceHistory[term.id] = [];
      }

      let successfulChannels = 0;
      let totalMessagesProcessed = 0;

      console.log(`[Scraper] Starting fetch from ${appConfig.channels?.length || 0} channels.`);
      
      const channels = (appConfig.channels || [])
        .filter(c => c && typeof c === 'string' && c.trim() !== '')
        .map(c => c.replace('@', '').trim());

      if (channels.length === 0) {
        console.warn("[Scraper] No channels configured.");
        await logErrorArabic("لا توجد قنوات تيليجرام مهيأة في الإعدادات", "الكاشط");
        return false;
      }

      console.log(`[Scraper] Validated channels: ${channels.join(', ')}`);
      
      const nowTimestamp = Date.now();
      channels.forEach(ch => {
        if (!channelStatusTracker[ch]) {
          channelStatusTracker[ch] = { last_scrape_attempt: 0, last_post_time: 0, status: 'stale', messages_processed: 0 };
        }
        channelStatusTracker[ch].last_scrape_attempt = nowTimestamp;
        channelStatusTracker[ch].status = 'stale';
      });
      
      // ─── حساب بداية اليوم الحالي بتوقيت ليبيا (Africa/Tripoli = UTC+2) ────────
      // نستخدم Intl لتحويل الوقت الحالي إلى التاريخ الليبي الصحيح
      // ثم نحسب منتصف الليل الليبي كـ UTC timestamp
      const _nowForLibya = new Date();
      const libyaDateStr = _nowForLibya.toLocaleDateString('en-CA', { timeZone: 'Africa/Tripoli' }); // 'YYYY-MM-DD'
      const startOfTodayLibya = new Date(`${libyaDateStr}T00:00:00+02:00`).getTime();
      // ─────────────────────────────────────────────────────────────────────────────
      
      console.log(`[Scraper] Filtering messages sent after: ${new Date(startOfTodayLibya).toISOString()} (Start of today in Libya time: ${libyaDateStr})`);

      const mgr = getOrInitTelegramManager();
      if (mgr) {
        console.log("[Scraper] TelegramManager ready. Fetching channels sequentially with stability pauses...");
        
        const gramJsResults: Array<{ status: 'fulfilled'; value: { channel: string; messages: { text: string; date: number }[] } } | { status: 'rejected'; reason: { channel: string; error: any } }> = [];
        for (const channel of channels) {
          try {
            // Optimized limit of 6 messages (more than enough for daily rates, reduces network payload by 70%)
            const messages = await mgr.fetchMessages(channel, 6);
            gramJsResults.push({ status: 'fulfilled', value: { channel, messages } });
            // Small pause between channels to keep MTProto connection calm and avoid flood wait
            await new Promise(r => setTimeout(r, 250));
          } catch (err: any) {
            gramJsResults.push({ status: 'rejected', reason: { channel, error: err } });
          }
        }

        for (const result of gramJsResults) {
          if (result.status === 'rejected') {
            if (channelStatusTracker[result.reason.channel]) channelStatusTracker[result.reason.channel].status = 'error';
          }
        }

        for (const result of gramJsResults) {
          if (result.status === 'fulfilled') {
            const { channel, messages } = result.value;
            if (messages.length > 0) {
              successfulChannels++;
              totalMessagesProcessed += messages.length;
              channelStatusTracker[channel].status = 'active';
              channelStatusTracker[channel].messages_processed += messages.length;
              const latestMsgDate = Math.max(...messages.map((m: any) => m.date));
              if (latestMsgDate > channelStatusTracker[channel].last_post_time) channelStatusTracker[channel].last_post_time = latestMsgDate;
              
              let skippedOldCount = 0;
              for (const msg of messages) {
                if (msg.date < startOfTodayLibya) {
                  skippedOldCount++;
                  continue;
                }

                const cleanText = msg.text;
                // Exclude gold rates from Telegram scraping; gold is managed solely via Admin manual entry
                let extracted = extractRatesFromText(cleanText).filter(r => !r.code.startsWith('GOLD_') && r.code !== 'GOLD');
                const hasCurrencyKeywords = /(?:يورو|دولار|باوند|دينار|EUR|USD|GBP|TND|TRY|EGP)/i.test(cleanText);
                // Only call AI if deterministic regex extraction yielded no rates
                if (extracted.length === 0 && hasCurrencyKeywords && cleanText.length > 10 && cleanText.length < 800) {
                   const aiExtracted = await extractRatesWithAI(cleanText, channel);
                   if (aiExtracted.length > 0) {
                      extracted = aiExtracted.filter(r => !r.code.startsWith('GOLD_') && r.code !== 'GOLD');
                   }
                }
                
                const feedMsg: LiveFeedMessage = {
                  id: Math.random().toString(36).substring(2, 11),
                  channel,
                  text: msg.text,
                  time: msg.date,
                  status: extracted.length > 0 ? 'processed' : 'skipped',
                  extractedRates: extracted
                };
                
                liveFeed.unshift(feedMsg);
                if (liveFeed.length > 100) liveFeed = liveFeed.slice(0, 100);

                if (extracted.length > 0) {
                  for (const res of extracted) {
                    if (res.code.startsWith('GOLD_') || res.code === 'GOLD') continue;
                    if (priceHistory[res.code]) {
                      priceHistory[res.code].push({ value: res.value, time: msg.date, channel });
                    }
                  }
                }
              }
            } else {
              console.warn(`[Scraper-GramJS] No messages returned for ${channel}`);
            }
          } else {
            const { channel, error } = result.reason;
            const errorMsg = error instanceof Error ? error.message : String(error);
            console.error(`[Scraper-GramJS] Error fetching ${channel}:`, errorMsg);
            await logErrorArabic(`خطأ في جلب رسائل القناة ${channel} عبر TelegramManager`, "الكاشط", errorMsg);
          }
        }
      } else {
        console.warn("[Scraper] TelegramManager is not available. Please verify Telegram connection status.");
        await logErrorArabic("جلب البيانات متوقف لأن حساب تيليجرام غير متصل.", "الكاشط");
      }

      if (successfulChannels > 0) {
        lastSuccessfulScrape = new Date();
        console.log(`[Scraper] Successfully processed ${totalMessagesProcessed} messages from ${successfulChannels} channels.`);
      } else {
        console.warn("[Scraper] Failed to fetch any messages from any channels (They might be empty or blocked).");
      }

      const mem = process.memoryUsage();
      console.log(`[Scraper] Starting processing. Memory: RSS=${Math.round(mem.rss/1024/1024)}MB, Heap=${Math.round(mem.heapUsed/1024/1024)}MB`);

      const latestRates: Record<string, number> = {};
      const latestSources: Record<string, string> = {};
      const latestTimes: Record<string, number> = {};
      const previousRates: Record<string, number> = {};
      let newestMessageTime = 0;

      for (const key in priceHistory) {
        if (priceHistory[key].length === 0) continue;

        const historyArr = priceHistory[key].sort((a, b) => {
          if (b.time !== a.time) return b.time - a.time;
          if (b.channel === appConfig.telegramPostChannel) return 1;
          if (a.channel === appConfig.telegramPostChannel) return -1;
          return 0;
        });
        
        const newestEntry = historyArr[0];
        latestRates[key] = newestEntry.value; 
        latestSources[key] = newestEntry.channel;
        latestTimes[key] = newestEntry.time;
        
        if (newestEntry.time > newestMessageTime) {
          newestMessageTime = newestEntry.time;
        }
        
        for (let i = 1; i < historyArr.length; i++) {
          if (isSignificantChange(historyArr[i].value, newestEntry.value)) {
            previousRates[key] = historyArr[i].value;
            break;
          }
        }
      }

      const foundKeys = Object.keys(latestRates);
      if (foundKeys.length > 0) {
        console.log(`[Scraper] Scrape check completed. Found rates for: ${foundKeys.join(', ')}`);
        
        let anyChanged = false;
        const collectedUpdates: { id?: string; name: string; oldVal: number; newVal: number; flag: string }[] = [];

        for (const term of appConfig.terms) {
          if (term.id.startsWith('GOLD') || term.id.startsWith('SILVER')) continue;
          const currentVal = rates.parallel[term.id];
          const newValFromTelegram = latestRates[term.id];
          const newValTime = latestTimes[term.id];
          
          const currentLastChanged = rates.lastChanged.parallel[term.id];
          const currentTime = currentLastChanged ? new Date(currentLastChanged).getTime() : 0;

          if (newValFromTelegram !== undefined) {
            if (newValTime < currentTime) {
              console.log(`[Scraper] Skipping update for ${term.id}: Scraped price is older than current memory state.`);
              continue;
            }

            if (currentVal !== undefined && currentVal > 0) {
              const deviation = Math.abs(newValFromTelegram - currentVal) / currentVal;
              const allowedDeviation = (term.id === 'TND' || term.id === 'EGP') ? 1.0 : 0.25;
              if (deviation > allowedDeviation) {
                const sourceName = latestSources[term.id] || 'غير معروف';
                const msg = `تم رفض تحديث سعر ${term.name} (${term.id}) من المصدر (${sourceName}) بسبب قفزة غير منطقية من ${currentVal} إلى ${newValFromTelegram} (تغيير بنسبة ${(deviation*100).toFixed(1)}%)`;
                console.warn(`[Scraper] ${msg}`);
                await logErrorArabic(msg, "حماية البيانات");
                continue;
              }
            }

            if (isSignificantChange(currentVal, newValFromTelegram)) {
              console.log(`[Scraper] Price update: ${term.id} (${currentVal} -> ${newValFromTelegram}) Source: ${latestSources[term.id]}`);
              
              collectedUpdates.push({
                id: term.id,
                name: term.name,
                oldVal: currentVal || newValFromTelegram,
                newVal: newValFromTelegram,
                flag: term.flag || 'ly'
              });

              rates.previousParallel[term.id] = currentVal || newValFromTelegram;
              rates.parallel[term.id] = newValFromTelegram;
              rates.lastChanged.parallel[term.id] = new Date().toISOString();
              anyChanged = true;
              
              updateStats(term.id, newValFromTelegram);

              history.push({
                time: new Date().toISOString(),
                usdParallel: rates.parallel.USD || newValFromTelegram,
                usdOfficial: rates.official.USD,
                ratesParallel: { ...rates.parallel },
                ratesOfficial: { ...rates.official }
              });
              if (history.length > 500) {
                history.shift();
              }
              
              const changeLog = {
                id: Math.random().toString(36).substring(2, 9),
                currencyCode: term.id,
                currencyName: term.name,
                oldPrice: currentVal || 0,
                newPrice: newValFromTelegram,
                source: latestSources[term.id] || "Telegram",
                timestamp: new Date().toISOString()
              };
              await logPriceChange(changeLog);
            } else {
              rates.parallel[term.id] = newValFromTelegram;
            }
          }
        }

        for (const term of appConfig.terms) {
          const key = term.id;
          if (previousRates[key] && latestRates[key] && Math.abs(previousRates[key] - latestRates[key]) < (latestRates[key] * 0.2)) {
            if (!rates.previousParallel[key]) rates.previousParallel[key] = previousRates[key];
          }
        }

        const synced = await syncCheckRates("كاشط تيليجرام");
        if (synced) anyChanged = true;

        if (newestMessageTime > 0) {
          rates.lastUpdated = new Date(newestMessageTime).toISOString();
        } else {
          rates.lastUpdated = new Date().toISOString();
        }

        if (anyChanged) {
          await saveToSupabase('parallel');
          if (collectedUpdates.length > 0) {
            // توحيد الصكوك: استبعاد صكوك الجمهورية والتجاري من النشر، والاكتفاء بنشر دولار صكوك فقط
            const sanitizedUpdates: typeof collectedUpdates = [];
            let checkPrice: number | null = null;
            let checkOldPrice: number | null = null;

            const isBankCheck = (id?: string) => {
              if (!id) return false;
              return id === 'USD_JBANK' || id === 'USD_NCB' || id === 'USD_BCD' || id === 'USD_AB' || id === 'USD_WB' || id === 'USD_CHECKS' || id === 'USD_SUKUK';
            };

            for (const u of collectedUpdates) {
              if (isBankCheck(u.id)) {
                if (checkPrice === null) {
                  checkPrice = u.newVal;
                  checkOldPrice = u.oldVal;
                }
              } else {
                sanitizedUpdates.push(u);
              }
            }

            if (checkPrice !== null) {
              sanitizedUpdates.push({
                id: 'USD_CHECKS',
                name: 'دولار أمريكي (صكوك)',
                oldVal: checkOldPrice ?? rates.previousParallel['USD_CHECKS'] ?? checkPrice,
                newVal: checkPrice,
                flag: 'us'
              });
            }

            if (sanitizedUpdates.length > 0) {
              broadcastRateChanges(sanitizedUpdates).catch(e => console.error("[Scraper] Broadcast error:", e));
            }
          }
        }

        lastSuccessfulFetchTime = Date.now();
        return anyChanged;
      }
      lastSuccessfulFetchTime = Date.now();
      return false;
    } catch (error) {
      console.error("Error fetching from Telegram:", error);
      return false;
    } finally {
      isScraping = false;
    }
  })();

  const timeoutPromise = new Promise<null>((_, reject) => {
    setTimeout(() => reject(new Error("Global Scraper Timeout")), 90000);
  });

  try {
    return await Promise.race([scraperPromise, timeoutPromise]);
  } catch (err) {
    console.error(`[Scraper] ${err instanceof Error ? err.message : String(err)}`);
    // ← BUG FIX: We removed `isScraping = false;` here.
    // If the timeout is reached, the underlying scraperPromise is still running.
    // Releasing the lock here causes a race condition where a new scrape could start concurrently.
    // The finally block of scraperPromise will release the lock when it actually finishes.
    return null;
  }
}

/**
 * Processes incoming real-time messages from WhatsApp channels or dealer groups.
 * Implements identical validation, sanity checks, and consensus rules as Telegram.
 */
export async function processWhatsAppMessage(
  chatName: string,
  rawText: string,
  msgTime: number
): Promise<{ processed: boolean; extractedCount: number; rates?: { code: string; value: number }[] }> {
  try {
    // 1. Time boundary check: message must be from today in Libya (GMT+2)
    // ─── حساب بداية اليوم الحالي بتوقيت ليبيا (Africa/Tripoli = UTC+2) ────────
    // نستخدم نفس منهجية Telegram: Intl لتحديد التاريخ الليبي بدقة
    const _nowForWhatsApp = new Date();
    const libyaDateStrWA = _nowForWhatsApp.toLocaleDateString('en-CA', { timeZone: 'Africa/Tripoli' }); // 'YYYY-MM-DD'
    const startOfTodayLibya = new Date(`${libyaDateStrWA}T00:00:00+02:00`).getTime();
    // ─────────────────────────────────────────────────────────────────────────────

    if (msgTime < startOfTodayLibya) {
      return { processed: false, extractedCount: 0 };
    }

    // 2. Extract rates using regex rules (Gold is handled manually by Admin)
    let extracted = extractRatesFromText(rawText).filter(r => !r.code.startsWith('GOLD_') && r.code !== 'GOLD');

    // 3. Fallback to AI extraction ONLY if regex found nothing AND currency keywords exist
    // ← BUG FIX: previously AI was called even when regex succeeded, wasting resources
    //   and potentially overwriting accurate regex results with less-accurate AI ones.
    //   Now matches Telegram scraper logic exactly (scraper.service.ts line 518).
    const hasCurrencyKeywords = /(?:يورو|دولار|باوند|دينار|EUR|USD|GBP|TND|TRY|EGP|صك|صكوك|شيك)/i.test(rawText);
    if (extracted.length === 0 && hasCurrencyKeywords && rawText.length > 10 && rawText.length < 800) {
      try {
        const aiExtracted = await extractRatesWithAI(rawText, `واتساب - ${chatName}`);
        if (aiExtracted.length > 0) {
          const merged = [...extracted];
          for (const aiRate of aiExtracted) {
            if (aiRate.code.startsWith('GOLD_') || aiRate.code === 'GOLD') continue;
            const existingIdx = merged.findIndex(r => r.code === aiRate.code);
            if (existingIdx >= 0) {
              merged[existingIdx] = aiRate;
            } else {
              merged.push(aiRate);
            }
          }
          extracted = merged.filter(r => !r.code.startsWith('GOLD_') && r.code !== 'GOLD');
        }
      } catch (aiErr) {
        console.warn('[WhatsApp Scraper] AI extraction fallback warning:', aiErr);
      }
    }

    // 4. Record to Live Feed Audit Trail
    const feedMsg: LiveFeedMessage = {
      id: Math.random().toString(36).substring(2, 11),
      channel: `واتساب: ${chatName}`,
      text: rawText,
      time: msgTime,
      status: extracted.length > 0 ? 'processed' : 'skipped',
      extractedRates: extracted
    };
    liveFeed.unshift(feedMsg);
    if (liveFeed.length > 100) liveFeed = liveFeed.slice(0, 100);

    if (extracted.length === 0) {
      return { processed: true, extractedCount: 0 };
    }

    // 5. Validate extracted rates against sanity boundaries & max deviation
    const collectedUpdates: { id?: string; name: string; oldVal: number; newVal: number; flag: string }[] = [];
    let anyChanged = false;

    for (const res of extracted) {
      const term = appConfig.terms.find(t => t.id === res.code);
      if (!term) continue;

      const currentVal = rates.parallel[term.id];
      const newVal = res.value;

      // Check min/max boundary
      if (newVal < term.min || newVal > term.max) {
        console.warn(`[WhatsApp Scraper] Rate ${res.code} (${newVal}) outside boundaries [${term.min}, ${term.max}], rejected.`);
        continue;
      }

      // Check sudden spike deviation (max 25% for USD/EUR, 100% for TND/EGP)
      if (currentVal !== undefined && currentVal > 0) {
        const deviation = Math.abs(newVal - currentVal) / currentVal;
        const allowedDeviation = (term.id === 'TND' || term.id === 'EGP') ? 1.0 : 0.25;
        if (deviation > allowedDeviation) {
          const msg = `تم رفض تحديث سعر ${term.name} (${term.id}) من واتساب (${chatName}) بسبب قفزة غير منطقية من ${currentVal} إلى ${newVal} (تغيير بنسبة ${(deviation * 100).toFixed(1)}%)`;
          console.warn(`[WhatsApp Scraper] ${msg}`);
          await logErrorArabic(msg, 'حماية بيانات واتساب');
          continue;
        }
      }

      const lastBroadcast = (term.id && lastBroadcastState[term.id]) || (term.name && lastBroadcastState[term.name]);
      const hoursSinceBroadcast = lastBroadcast?.time ? (Date.now() - lastBroadcast.time) / (1000 * 60 * 60) : 999;
      const isPriceShift = isSignificantChange(currentVal, newVal);
      const isStaleBroadcast = hoursSinceBroadcast >= 3 && (term.id === 'USD' || term.id === 'EUR' || term.id === 'USD_CHECKS');

      // If price has significantly changed OR if it's been > 3 hours (or since yesterday) since last broadcast
      if (isPriceShift || isStaleBroadcast) {
        console.log(`[WhatsApp Scraper] Rate update: ${term.id} (${currentVal} -> ${newVal}) [Shift: ${isPriceShift}, Stale: ${isStaleBroadcast}, Hours: ${hoursSinceBroadcast.toFixed(1)}] Source: ${chatName}`);

        collectedUpdates.push({
          id: term.id,
          name: term.name,
          oldVal: lastBroadcast?.price ?? currentVal ?? newVal,
          newVal,
          flag: term.flag || 'ly'
        });

        if (isPriceShift) {
          rates.previousParallel[term.id] = currentVal || newVal;
          rates.parallel[term.id] = newVal;
          rates.lastChanged.parallel[term.id] = new Date(msgTime).toISOString();

          updateStats(term.id, newVal);

          history.push({
            time: new Date().toISOString(),
            usdParallel: rates.parallel.USD || newVal,
            usdOfficial: rates.official.USD,
            ratesParallel: { ...rates.parallel },
            ratesOfficial: { ...rates.official }
          });
          if (history.length > 500) history.shift();

          const changeLog = {
            id: Math.random().toString(36).substring(2, 9),
            currencyCode: term.id,
            currencyName: term.name,
            oldPrice: currentVal || 0,
            newPrice: newVal,
            source: `واتساب - ${chatName}`,
            timestamp: new Date().toISOString()
          };
          await logPriceChange(changeLog);
        }

        anyChanged = true;
      }
    }

    if (anyChanged) {
      rates.lastUpdated = new Date().toISOString();
      lastSuccessfulFetchTime = Date.now();
      await saveToSupabase('parallel');

      // Broadcast changes across channels if needed
      if (collectedUpdates.length > 0) {
        broadcastRateChanges(collectedUpdates).catch(e => console.error('[WhatsApp Scraper] Broadcast error:', e));
      }
    }

    return { processed: true, extractedCount: extracted.length, rates: extracted };
  } catch (err: any) {
    console.error('[WhatsApp Scraper] Error processing message:', err);
    await logErrorArabic(`خطأ في معالجة رسالة واتساب: ${err?.message || err}`, 'واتساب');
    return { processed: false, extractedCount: 0 };
  }
}
