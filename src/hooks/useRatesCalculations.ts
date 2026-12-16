import { useState, useMemo } from "react";
import { Rates, HistoryPoint, CURRENCIES, METAL_IDS } from "../types/rates";
import { SearchableItem } from "../utils/smartSearch";
import { usePriceFlash } from "./usePriceFlash";
import { Minus, Activity, TrendingUp } from "lucide-react";
import { getRateHistory, libyaDayKey } from '../utils/rateHistory';
import { detectCurrency } from "../utils/detectCurrency";
import { convertAmounts } from "../utils/converter";
import { useI18n } from "../i18n";

interface UseRatesCalculationsProps {
  rates: Rates | null;
  history: HistoryPoint[];
  configTerms: any[];
  selectedRate: { code: string; name: string; market: 'official' | 'parallel' } | null;
}

export function useRatesCalculations({
  rates,
  history,
  configTerms,
  selectedRate,
}: UseRatesCalculationsProps) {
  const { t, itemName } = useI18n();
  const [requestedChartRange, setChartRange] = useState<'24h' | '7d' | 'all'>('7d');
  const chartRange = selectedRate?.market === 'official' && requestedChartRange === '24h' ? '7d' : requestedChartRange;

  // Derive dynamic currencies from configTerms to support user-added currencies
  const dynamicCurrencies = useMemo(() => {
    if (configTerms.length === 0) return CURRENCIES;
    return configTerms
      .filter(t => t.id !== "OFFICIAL_USD" && !t.id.startsWith("USD_") && !METAL_IDS.includes(t.id))
      .map(t => ({ code: t.id, name: t.name, flag: t.flag }));
  }, [configTerms]);

  // Comprehensive official currency list
  const officialCurrencyList = useMemo(() => {
    const list = [...CURRENCIES];
    dynamicCurrencies.forEach(dc => {
      if (!list.some(item => item.code === dc.code)) {
        list.push({ code: dc.code, name: dc.name, flag: dc.flag });
      }
    });
    return list;
  }, [dynamicCurrencies]);

  const filteredHistory = useMemo(() => {
    if (!history.length) return [];
    if (selectedRate?.market === 'official' && chartRange !== 'all') {
      const firstDay = libyaDayKey(Date.now() - 6 * 86400000), today = libyaDayKey(Date.now());
      return history.filter(point => { const day = libyaDayKey(point.time); return day >= firstDay && day <= today; });
    }
    const now = new Date();
    let cutoff: Date | null = null;
    
    if (chartRange === '24h') {
      cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    } else if (chartRange === '7d') {
      cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    }
    
    if (!cutoff) return history;
    return history.filter(h => new Date(h.time) >= cutoff!);
  }, [history, chartRange, selectedRate?.market]);

  const chartData = useMemo(() => {
    const targetRate = selectedRate || { code: 'USD', name: itemName('USD'), market: 'parallel' as const };
    return getRateHistory(filteredHistory, targetRate);
  }, [selectedRate, filteredHistory]);

  const chartStats = useMemo(() => {
    if (!chartData.length) return { max: 0, min: 0, avg: 0, isUp: true, change: 0, changePercent: 0 };
    const values = chartData.map(d => d.value);
    const first = values[0];
    const last = values[values.length - 1];
    const change = selectedRate?.market === 'official' ? (Math.round(last * 10000) - Math.round(first * 10000)) / 10000 : last - first;
    const isUp = change >= 0;
    const changePercent = first !== 0 ? (change / first) * 100 : 0;
    return {
      max: Math.max(...values),
      min: Math.min(...values),
      avg: values.reduce((a, b) => a + b, 0) / values.length,
      isUp,
      change,
      changePercent
    };
  }, [chartData, selectedRate?.market]);

  const advancedStats = useMemo(() => {
    const targetRate = selectedRate || { code: 'USD', name: itemName('USD'), market: 'parallel' as const };
    if (!history.length) return { ma30: 0, support: 0, resistance: 0 };
    
    const now = new Date();
    const cutoff30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    
    const firstDay = libyaDayKey(Date.now() - 29 * 86400000);
    const elements30d = getRateHistory(history.filter(h => targetRate.market === 'official'
      ? libyaDayKey(h.time) >= firstDay : new Date(h.time) >= cutoff30d), targetRate).map(point => point.value);
    
    if (elements30d.length === 0) return { ma30: 0, support: 0, resistance: 0 };
    
    const sum = elements30d.reduce((a, b) => a + b, 0);
    const avg = sum / elements30d.length;
    const support = Math.min(...elements30d);
    const resistance = Math.max(...elements30d);
    
    return {
      ma30: avg,
      support,
      resistance
    };
  }, [history, selectedRate]);

  // 24h Trends
  const trends24h = useMemo(() => {
    if (!history.length || !rates) return {};
    
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    // Reference must actually be ~24h old: the last point at/before then,
    // or the first point within an hour after. A history that only spans
    // a few hours has no 24h trend, not a short-span change labelled 24h.
    let record24h = null;
    for (const point of history) {
      const time = Date.parse(point.time);
      if (!Number.isFinite(time)) continue;
      if (time <= oneDayAgo) record24h = point;
      else { if (!record24h && time - oneDayAgo <= 60 * 60 * 1000) record24h = point; break; }
    }
    if (!record24h) return {};

    const trends: Record<string, { parallel?: number, official?: number }> = {};

    Object.keys(rates.parallel).forEach(code => {
      const current = rates.parallel[code];
      const previous = record24h.ratesParallel?.[code] || (code === 'USD' ? record24h.usdParallel : null);
      if (current && previous) {
        trends[code] = { ...trends[code], parallel: ((current - previous) / previous) * 100 };
      }
    });

    dynamicCurrencies.forEach(curr => {
      const current = rates.official[curr.code];
      const previous = record24h.ratesOfficial?.[curr.code] || (curr.code === 'USD' ? record24h.usdOfficial : null);
      if (current && previous) {
        trends[curr.code] = { ...trends[curr.code], official: ((current - previous) / previous) * 100 };
      }
    });

    return trends;
  }, [history, rates, dynamicCurrencies]);

  // Stale currencies (> 7 days)
  const staleCurrencies = useMemo(() => {
    const result = new Set<string>();
    if (!history.length || configTerms.length === 0) return result;
    
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    
    configTerms.forEach(term => {
      if (term.id === "USD" || term.id === "OFFICIAL_USD") return;

      const termPoints = history.map(h => ({
        time: new Date(h.time),
        value: h.ratesParallel ? (h.ratesParallel[term.id] || 0) : 0
      })).filter(h => h.value > 0);
      
      if (termPoints.length === 0) {
        result.add(term.id);
        return;
      }
      
      termPoints.sort((a, b) => a.time.getTime() - b.time.getTime());
      
      const latestValue = termPoints[termPoints.length - 1].value;
      const latestTime = termPoints[termPoints.length - 1].time;
      
      if (latestTime.getTime() < sevenDaysAgo.getTime()) {
        result.add(term.id);
        return;
      }
      
      let lastDifferentTime = null;
      for (let i = termPoints.length - 2; i >= 0; i--) {
        if (termPoints[i].value !== latestValue) {
          lastDifferentTime = termPoints[i].time;
          break;
        }
      }
      
      if (!lastDifferentTime) {
         if (termPoints[0].time.getTime() < sevenDaysAgo.getTime()) {
             result.add(term.id);
         }
      } else {
         if (lastDifferentTime.getTime() < sevenDaysAgo.getTime()) {
             result.add(term.id);
         }
      }
    });

    return result;
  }, [history, configTerms]);

  const marketStatus = useMemo(() => {
    const usdTrend = trends24h['USD']?.parallel || 0;
    const absChange = Math.abs(usdTrend);
    
    if (absChange < 0.5) {
      return { 
        label: t('market.stable'), 
        description: t('market.stableDesc'),
        color: 'text-emerald-400',
        bg: 'bg-emerald-500/10',
        border: 'border-emerald-500/20',
        icon: Minus
      };
    } else if (absChange <= 2) {
      return { 
        label: t('market.volatile'), 
        description: t('market.volatileDesc'),
        color: 'text-amber-400',
        bg: 'bg-amber-500/10',
        border: 'border-amber-500/20',
        icon: Activity
      };
    } else {
      return { 
        label: t('market.highlyVolatile'), 
        description: t('market.highlyVolatileDesc'),
        color: 'text-rose-400',
        bg: 'bg-rose-500/10',
        border: 'border-rose-500/20',
        icon: TrendingUp
      };
    }
  }, [trends24h, t]);

  // Converter State & Logic
  const [convActiveField, setConvActiveField] = useState<'top' | 'parallel' | 'official'>('top');
  const [convInputValue, setConvInputValue] = useState<string>('100');
  const [convCurrency, setConvCurrency] = useState<string>('USD');

  const { topAmount, parallelAmount, officialAmount } = useMemo(() => {
    if (!rates) return { topAmount: null, parallelAmount: null, officialAmount: null };
    return convertAmounts(
      convActiveField, convInputValue,
      rates.parallel[convCurrency] || 0,
      rates.official[convCurrency] || 0,
      detectCurrency(convInputValue) === 'LYD',
    );
  }, [convActiveField, convInputValue, convCurrency, rates]);

  // Flagship USD calculations
  const usdRate = rates?.parallel["USD"] || 0;
  const usdFlash = usePriceFlash(usdRate);
  const prevUsdRate = rates?.previousParallel?.["USD"] || 0;
  const usdIsUp = prevUsdRate > 0 && usdRate > prevUsdRate;
  const usdIsDown = prevUsdRate > 0 && usdRate < prevUsdRate;
  const usdChange = prevUsdRate > 0 ? Math.abs(usdRate - prevUsdRate) : 0;

  const usdChecksRate = rates?.parallel["USD_JBANK"] || rates?.parallel["USD_NCB"] || rates?.parallel["USD_CHECKS"] || 0;
  const prevUsdChecksRate = rates?.previousParallel?.["USD_JBANK"] || rates?.previousParallel?.["USD_NCB"] || rates?.previousParallel?.["USD_CHECKS"] || 0;
  const usdChecksIsUp = prevUsdChecksRate > 0 && usdChecksRate > prevUsdChecksRate;
  const usdChecksIsDown = prevUsdChecksRate > 0 && usdChecksRate < prevUsdChecksRate;
  const usdChecksFlash = usePriceFlash(usdChecksRate);
  const usdChecksChange = prevUsdChecksRate > 0 ? Math.abs(usdChecksRate - prevUsdChecksRate) : 0;
  const usdChecksSpread = usdChecksRate > 0 && usdRate > 0 ? usdChecksRate - usdRate : 0;
  const usdChecksLastChanged = rates?.lastChanged?.parallel?.["USD_JBANK"] || rates?.lastChanged?.parallel?.["USD_NCB"] || rates?.lastChanged?.parallel?.["USD_CHECKS"] || rates?.lastUpdated;
  const usdLastChanged = rates?.lastChanged?.parallel?.["USD"] || rates?.lastUpdated;

  const officialUsdRate = rates?.official?.["USD"] || 0;
  const prevOfficialUsdRate = rates?.previousOfficial?.["USD"] || 0;
  const officialUsdFlash = usePriceFlash(Number(officialUsdRate.toFixed(4)));
  const officialUsdLastChanged = rates?.lastChanged?.official?.["USD"] || rates?.lastUpdated;

  // Smart Search All Items
  const allSearchableItems: SearchableItem[] = useMemo(() => {
    if (!rates) return [];
    const list: SearchableItem[] = [];

    // 1. Parallel USD Cash
    list.push({
      id: 'USD',
      code: 'USD',
      name: itemName('USD'),
      category: 'parallel',
      categoryLabel: t('cat.parallelCash'),
      flag: 'us',
      aliases: ['دولار', 'دولر', 'كاش', 'امريكي', 'dollar', 'usd', 'نقدي', 'ورق', 'طرابلس', 'بنغازي'],
      rate: usdRate,
      prevRate: prevUsdRate,
      trend: trends24h['USD']?.parallel,
      lastChangedDate: rates?.lastChanged?.parallel?.['USD'],
      decimals: 2
    });

    // 2. Parallel USD Checks Master
    list.push({
      id: 'USD_CHECKS',
      code: 'USD_CHECKS',
      name: itemName('USD_CHECKS'),
      category: 'checks',
      categoryLabel: t('cat.bankCheques'),
      flag: 'building',
      aliases: ['صكوك', 'شكوك', 'شيك', 'شيكات', 'صك', 'صكوك المصارف', 'check', 'checks', 'دولار صكوك'],
      rate: usdChecksRate,
      prevRate: prevUsdChecksRate,
      trend: trends24h['USD_CHECKS']?.parallel,
      lastChangedDate: usdChecksLastChanged,
      decimals: 2
    });

    // 3. Foreign Currencies, Bank Checks, Transfers & Metals from configTerms
    configTerms.forEach(term => {
      if (term.id === 'USD' || term.id === 'OFFICIAL_USD') return;

      const isMetal = METAL_IDS.includes(term.id);
      const isCheck = term.id.startsWith('USD_') && !['USD_TR', 'USD_AE', 'USD_CN'].includes(term.id);
      const isTransfer = ['USD_TR', 'USD_AE', 'USD_CN'].includes(term.id);
      const isSilver = term.id.includes('SILVER');

      let category: SearchableItem['category'] = 'parallel';
      let categoryLabel = t('cat.parallel');

      if (isMetal) {
        category = 'metals';
        categoryLabel = isSilver ? t('cat.silver') : t('cat.gold');
      } else if (isCheck) {
        category = 'checks';
        categoryLabel = 'صكوك مصرفية';
      } else if (isTransfer) {
        category = 'transfers';
        categoryLabel = t('cat.transfers');
      }

      const rate = rates.parallel?.[term.id] || 0;
      const prevRate = rates.previousParallel?.[term.id] || 0;

      list.push({
        id: term.id,
        code: term.id,
        name: itemName(term.id, term.name),
        category,
        categoryLabel,
        flag: term.flag || (isMetal ? (isSilver ? 'silver' : 'gold') : 'coins'),
        aliases: [],
        rate,
        prevRate,
        trend: trends24h[term.id]?.parallel,
        lastChangedDate: rates.lastChanged?.parallel?.[term.id],
        decimals: isSilver ? 2 : (isMetal ? 0 : 2)
      });
    });

    // 4. Official Central Bank Currencies
    dynamicCurrencies.forEach(curr => {
      const rate = rates.official?.[curr.code] || 0;
      const prevRate = rates.previousOfficial?.[curr.code] || 0;

      list.push({
        id: 'OFFICIAL_' + curr.code,
        code: curr.code,
        name: `${itemName(curr.code, curr.name)} ${t('cat.officialSuffix')}`,
        category: 'official',
        categoryLabel: t('cat.official'),
        flag: curr.flag,
        aliases: [curr.code, curr.name, 'رسمي', 'مركزي', 'مصرف ليبيا المركزي'],
        rate,
        prevRate,
        trend: trends24h[curr.code]?.official,
        lastChangedDate: rates.lastChanged?.official?.[curr.code],
        decimals: 4
      });
    });

    return list;
  }, [rates, configTerms, dynamicCurrencies, trends24h, usdRate, prevUsdRate, usdChecksRate, prevUsdChecksRate, usdChecksLastChanged, t, itemName]);

  return {
    chartRange,
    setChartRange,
    dynamicCurrencies,
    officialCurrencyList,
    filteredHistory,
    chartData,
    chartStats,
    advancedStats,
    trends24h,
    staleCurrencies,
    marketStatus,
    convActiveField,
    setConvActiveField,
    convInputValue,
    setConvInputValue,
    convCurrency,
    setConvCurrency,
    topAmount,
    parallelAmount,
    officialAmount,
    usdRate,
    prevUsdRate,
    usdIsUp,
    usdIsDown,
    usdChange,
    usdFlash,
    usdChecksRate,
    prevUsdChecksRate,
    usdChecksIsUp,
    usdChecksIsDown,
    usdChecksFlash,
    usdChecksChange,
    usdChecksSpread,
    usdChecksLastChanged,
    usdLastChanged,
    officialUsdRate,
    prevOfficialUsdRate,
    officialUsdFlash,
    officialUsdLastChanged,
    allSearchableItems,
  };
}
