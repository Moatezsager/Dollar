import { HistoryPoint, Rates } from '../types/rates';
import { libyaDayKey, mergeHistoryPoints } from './rateHistory';
import { safeFormatNumber } from '../i18n/format';

export type SpreadRange = 1 | 7 | 30;
export type SpreadMetric = 'gap' | 'premium' | 'prices';
export const SPREAD_STALE_MS = 12 * 3600000;
export const SPREAD_REFERENCE_DAYS = 7;
export const SPREAD_MAX_AMOUNT = 1_000_000_000;
const DAY = 86400000;
const EPSILON = 0.00000001;

export interface SpreadPoint {
  time: number;
  cash: number;
  checks: number;
  gap: number;
  premium: number;
}

export interface SpreadBin {
  time: number;
  cash: number | null;
  checks: number | null;
  gap: number | null;
  premium: number | null;
  count: number;
}

export function spreadNumber(value: number, signed = false) {
  const cleaned = Math.abs(value) < EPSILON ? 0 : value;
  return `${signed && cleaned > 0 ? '+' : ''}${safeFormatNumber('en-GB', cleaned, {
    minimumFractionDigits: 2, maximumFractionDigits: 4,
  })}`;
}

export function getSpreadHistory(history: HistoryPoint[], now = Date.now()): SpreadPoint[] {
  const merged = mergeHistoryPoints(history.filter(point => {
    const time = Date.parse(point?.time);
    return Number.isFinite(time) && time <= now;
  }));
  const points: SpreadPoint[] = [];
  for (const point of merged) {
    const time = Date.parse(point.time);
    if (point.aggregation === 'daily') continue;
    const observed = point.observed?.parallel;
    // Carried values and bank-specific check aliases cannot establish a shared cash/check quote.
    if (!Array.isArray(observed) || !observed.includes('USD') || !observed.includes('USD_CHECKS')) continue;
    const cash = point.ratesParallel?.USD, checks = point.ratesParallel?.USD_CHECKS;
    if (typeof cash !== 'number' || typeof checks !== 'number' || !Number.isFinite(cash) || !Number.isFinite(checks) || cash <= 0 || checks <= 0) continue;
    const gap = checks - cash, premium = gap / cash * 100;
    if (Number.isFinite(gap) && Number.isFinite(premium)) points.push({ time, cash, checks, gap, premium });
  }
  return points.sort((a, b) => a.time - b.time);
}

export function compareSpreadAmount(point: SpreadPoint | null, input: string) {
  const amount = Number(input);
  if (!point || !input.trim() || !Number.isFinite(amount) || amount < 0 || amount > SPREAD_MAX_AMOUNT
    || !Number.isFinite(point.cash) || !Number.isFinite(point.checks) || point.cash <= 0 || point.checks <= 0) return null;
  const cash = amount * point.cash, checks = amount * point.checks, gap = amount * (point.checks - point.cash);
  if (![cash, checks, gap].every(value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 10000)) return null;
  return { amount, cash, checks, gap };
}

function meanBin(time: number, points: SpreadPoint[]): SpreadBin {
  const result: SpreadBin = { time, cash: null, checks: null, gap: null, premium: null, count: points.length };
  if (!points.length) return result;
  for (const key of ['cash', 'checks', 'gap', 'premium'] as const) {
    let mean = 0;
    points.forEach((point, index) => { mean += (point[key] - mean) / (index + 1); });
    result[key] = Math.abs(mean) < EPSILON ? 0 : mean;
  }
  return result;
}

function percentile(values: number[], fraction: number) {
  const ordered = [...values].sort((a, b) => a - b);
  const index = (ordered.length - 1) * fraction, lower = Math.floor(index), weight = index - lower;
  return ordered[lower] * (1 - weight) + ordered[Math.ceil(index)] * weight;
}

export function buildSpreadModel(history: HistoryPoint[], rates: Rates | null, range: SpreadRange, now = Date.now()) {
  const points = getSpreadHistory(history, now);
  let latest = points.at(-1) || null;
  const todayStart = Date.parse(`${libyaDayKey(now)}T00:00:00+02:00`);
  const start = todayStart - (range - 1) * DAY;
  const selected = points.filter(point => point.time >= start);
  const days = new Map<number, SpreadPoint[]>();
  for (const point of selected) {
    const day = Date.parse(`${libyaDayKey(point.time)}T00:00:00+02:00`);
    const values = days.get(day) || [];
    values.push(point); days.set(day, values);
  }
  const daily = [...days].map(([day, values]) => meanBin(day, values));
  const step = range === 1 ? 3600000 : DAY;
  const groups = range === 1 ? new Map<number, SpreadPoint[]>() : days;
  if (range === 1) for (const point of selected) {
    const hour = todayStart + Math.floor((point.time - todayStart) / step) * step;
    const values = groups.get(hour) || []; values.push(point); groups.set(hour, values);
  }
  const bins = Array.from({ length: range === 1 ? Math.floor((now - todayStart) / step) + 1 : range },
    (_, index) => meanBin(start + index * step, groups.get(start + index * step) || []));
  const previousDays = daily.filter(day => latest && libyaDayKey(day.time) < libyaDayKey(latest.time));
  const reference = previousDays.length >= SPREAD_REFERENCE_DAYS ? {
    days: previousDays.length,
    gap: percentile(previousDays.map(day => day.gap!), 0.5),
    premium: percentile(previousDays.map(day => day.premium!), 0.5),
    lower: percentile(previousDays.map(day => day.premium!), 0.25),
    upper: percentile(previousDays.map(day => day.premium!), 0.75),
  } : null;
  const currentCash = rates?.parallel?.USD, currentChecks = rates?.parallel?.USD_CHECKS;
  const currentValid = typeof currentCash === 'number' && typeof currentChecks === 'number'
    && currentCash > 0 && currentChecks > 0 && Number.isFinite(currentCash) && Number.isFinite(currentChecks);
  // The current pair coexists since the later of its two real change times.
  // When local history missed that row (deferred/failed history fetch), the
  // headline gap must still match the displayed prices instead of staying
  // pending on an older shared snapshot. This only sets `latest`; it never
  // enters selected/bins, so no historical snapshot is fabricated. Without
  // both change times we cannot date the pair, so pending stays honest.
  const pairTime = Math.max(
    Date.parse(rates?.lastChanged?.parallel?.USD || ''),
    Date.parse(rates?.lastChanged?.parallel?.USD_CHECKS || ''),
  );
  if (currentValid && Number.isFinite(pairTime) && pairTime <= now && (!latest || pairTime >= latest.time)
    && (!latest || Math.abs(latest.cash - currentCash!) > EPSILON || Math.abs(latest.checks - currentChecks!) > EPSILON)) {
    const gap = currentChecks! - currentCash!, premium = gap / currentCash! * 100;
    if (Number.isFinite(gap) && Number.isFinite(premium)) latest = { time: pairTime, cash: currentCash!, checks: currentChecks!, gap, premium };
  }
  const pending = !!latest && currentValid
    && (Math.abs(latest.cash - currentCash!) > EPSILON || Math.abs(latest.checks - currentChecks!) > EPSILON);
  const position = !reference || !latest ? 'insufficient' : latest.premium > reference.upper + EPSILON ? 'above'
    : latest.premium < reference.lower - EPSILON ? 'below' : 'within';
  const first = selected[0] || null, last = selected.at(-1) || null;
  let meanGap = 0;
  daily.forEach((day, index) => { meanGap += (day.gap! - meanGap) / (index + 1); });
  return {
    latest, first, last, selected, bins, reference, position, pending, start,
    stale: !!latest && now - latest.time > SPREAD_STALE_MS,
    observedDays: days.size, meanGap: daily.length ? meanGap : null,
    min: selected.length ? Math.min(...selected.map(point => point.gap)) : null,
    max: selected.length ? Math.max(...selected.map(point => point.gap)) : null,
    change: first && last && first.time !== last.time ? last.gap - first.gap : null,
  };
}

export type SpreadTranslate = (key: string, vars?: Record<string, string | number>) => string;

// Arabic defaults keep the historical wording (and tests) when no translator is passed.
const READING_AR: Record<string, string> = {
  "secondary.reading.noPairHeadline": "بانتظار لقطة مشتركة للسعرين",
  "secondary.reading.noPairDetail": "ما عندناش رصد محفوظ يجمع الكاش والصكوك مع بعض. ما نحسبوش فرق من سعرين مسجّلين في أوقات مختلفة.",
  "secondary.reading.samePrice": "الكاش والصكوك بنفس السعر في آخر رصد",
  "secondary.reading.chequesHigher": "الصكوك أعلى من الكاش بـ {gap} د.ل للدولار",
  "secondary.reading.chequesLower": "الصكوك أقل من الكاش بـ {gap} د.ل للدولار",
  "secondary.reading.detailInvalid": "المقارنة تخص دولارًا واحدًا؛ لا يتوفر حساب صالح لمثال بمبلغ أكبر.",
  "secondary.reading.detailSame": "على مبلغ 1,000 دولار، ما فيش فرق في المقابل بين الكاش والصكوك، قبل الرسوم.",
  "secondary.reading.detailHigher": "يعني على 1,000 دولار، المقابل بالصكوك يزيد {amount} د.ل عن الكاش، قبل الرسوم.",
  "secondary.reading.detailLower": "يعني على 1,000 دولار، المقابل بالصكوك يقل {amount} د.ل عن الكاش، قبل الرسوم.",
  "secondary.reading.needTwo": "نحتاج رصدين داخل الفترة لنعرف كيف تغيّرت الفجوة.",
  "secondary.reading.cashName": "الكاش",
  "secondary.reading.chequesName": "الصكوك",
  "secondary.reading.priceUnchanged": "سعر {name} لم يتغيّر",
  "secondary.reading.priceUp": "سعر {name} زاد {amount} د.ل",
  "secondary.reading.priceDown": "سعر {name} نقص {amount} د.ل",
  "secondary.reading.priceMovementJoin": "، و",
  "secondary.reading.priceMovementSuffix": " بين أول وآخر رصد.",
  "secondary.reading.chequeSingular": "الصك",
  "secondary.reading.cashSingular": "الكاش",
  "secondary.reading.orderSwapped": "ترتيب السعرين تبدّل: {firstName} كان أعلى بـ {firstGap} د.ل، وفي آخر رصد {lastName} أعلى بـ {lastGap} د.ل للدولار.",
  "secondary.reading.returnedVaried": "الفرق رجع لقيمة البداية ({gap} د.ل)، لكنه تحرّك بين {min} و{max} د.ل خلال الرصد.",
  "secondary.reading.noChange": "ما رصدناش تغيّر في الفجوة بين أول وآخر رصد ({gap} د.ل للدولار).",
  "secondary.reading.widened": "الفجوة كبرت بـ {amount} د.ل؛ من {from} إلى {to} د.ل للدولار، بين أول وآخر رصد.",
  "secondary.reading.narrowed": "الفجوة ضاقت بـ {amount} د.ل؛ من {from} إلى {to} د.ل للدولار، بين أول وآخر رصد.",
  "secondary.reading.comparisonAbove": "نسبة الفجوة أعلى من النطاق الأوسط للأيام السابقة ({lower}% إلى {upper}%)، حسب متوسطات {days} يوم رصد، دون يوم آخر رصد.",
  "secondary.reading.comparisonBelow": "نسبة الفجوة أقل من النطاق الأوسط للأيام السابقة ({lower}% إلى {upper}%)، حسب متوسطات {days} يوم رصد، دون يوم آخر رصد.",
  "secondary.reading.comparisonWithin": "نسبة الفجوة داخل النطاق الأوسط للأيام السابقة ({lower}% إلى {upper}%)، حسب متوسطات {days} يوم رصد، دون يوم آخر رصد.",
  "secondary.reading.comparisonInsufficient": "المقارنة تحتاج {days} أيام رصد سابقة ضمن الفترة، دون يوم آخر رصد. السجل المتاح غير كافٍ للحكم.",
};
const defaultTranslate: SpreadTranslate = (key, vars) => {
  let text = READING_AR[key] ?? key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
};

export function spreadReading(model: ReturnType<typeof buildSpreadModel>, t: SpreadTranslate = defaultTranslate) {
  const { latest, first, last, reference, position } = model;
  if (!latest) return { headline: t('secondary.reading.noPairHeadline'), detail: t('secondary.reading.noPairDetail'), movement: '', priceMovement: '', comparison: '' };
  const gap = Math.abs(latest.gap) < EPSILON ? 0 : latest.gap;
  const headline = gap === 0 ? t('secondary.reading.samePrice')
    : t(gap > 0 ? 'secondary.reading.chequesHigher' : 'secondary.reading.chequesLower', { gap: spreadNumber(Math.abs(gap)) });
  const amountGap = Math.abs(gap) * 1000;
  const detail = !Number.isFinite(amountGap) ? t('secondary.reading.detailInvalid')
    : gap === 0 ? t('secondary.reading.detailSame')
    : t(gap > 0 ? 'secondary.reading.detailHigher' : 'secondary.reading.detailLower', { amount: spreadNumber(amountGap) });
  let movement = t('secondary.reading.needTwo');
  let priceMovement = '';
  if (first && last && first.time !== last.time) {
    priceMovement = [{ name: t('secondary.reading.cashName'), change: last.cash - first.cash }, { name: t('secondary.reading.chequesName'), change: last.checks - first.checks }]
      .map(item => Math.abs(item.change) < EPSILON
        ? t('secondary.reading.priceUnchanged', { name: item.name })
        : t(item.change > 0 ? 'secondary.reading.priceUp' : 'secondary.reading.priceDown', { name: item.name, amount: spreadNumber(Math.abs(item.change)) }))
      .join(t('secondary.reading.priceMovementJoin')) + t('secondary.reading.priceMovementSuffix');
    const firstGap = Math.abs(first.gap) < EPSILON ? 0 : first.gap;
    const lastGap = Math.abs(last.gap) < EPSILON ? 0 : last.gap;
    const sizeChange = Math.abs(lastGap) - Math.abs(firstGap);
    if (firstGap * lastGap < 0) {
      movement = t('secondary.reading.orderSwapped', {
        firstName: t(firstGap > 0 ? 'secondary.reading.chequeSingular' : 'secondary.reading.cashSingular'),
        firstGap: spreadNumber(Math.abs(firstGap)),
        lastName: t(lastGap > 0 ? 'secondary.reading.chequeSingular' : 'secondary.reading.cashSingular'),
        lastGap: spreadNumber(Math.abs(lastGap)),
      });
    } else if (Math.abs(sizeChange) < EPSILON) {
      const varied = model.min !== null && model.max !== null && model.max - model.min > EPSILON;
      movement = varied
        ? t('secondary.reading.returnedVaried', { gap: spreadNumber(Math.abs(lastGap)), min: spreadNumber(model.min!, true), max: spreadNumber(model.max!, true) })
        : t('secondary.reading.noChange', { gap: spreadNumber(Math.abs(lastGap)) });
    } else {
      movement = t(sizeChange > 0 ? 'secondary.reading.widened' : 'secondary.reading.narrowed', {
        amount: spreadNumber(Math.abs(sizeChange)), from: spreadNumber(Math.abs(firstGap)), to: spreadNumber(Math.abs(lastGap)),
      });
    }
  }
  const comparison = reference
    ? t(position === 'above' ? 'secondary.reading.comparisonAbove' : position === 'below' ? 'secondary.reading.comparisonBelow' : 'secondary.reading.comparisonWithin',
        { lower: spreadNumber(reference.lower, true), upper: spreadNumber(reference.upper, true), days: reference.days })
    : t('secondary.reading.comparisonInsufficient', { days: SPREAD_REFERENCE_DAYS });
  return { headline, detail, movement, priceMovement, comparison };
}
