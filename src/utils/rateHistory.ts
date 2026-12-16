import { HistoryPoint } from '../types/rates';

// Fixed valid options only (no style/component mix, no undefined values),
// constructed lazily inside try so an exotic engine can never crash module load.
let libyaDate: Intl.DateTimeFormat | null = null;
function getLibyaDate(): Intl.DateTimeFormat | null {
  try {
    libyaDate ??= new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch { libyaDate = null; }
  return libyaDate;
}
function tripoliParts(date: Date) {
  const fmt = getLibyaDate();
  if (fmt) {
    try {
      const parts = Object.fromEntries(fmt.formatToParts(date).map(part => [part.type, part.value]));
      if (parts.year && parts.month && parts.day) return parts;
    } catch { /* fall through to fixed-offset math */ }
  }
  const shifted = new Date(date.getTime() + 2 * 3600000); // Africa/Tripoli is UTC+2, no DST.
  const pad = (n: number) => String(n).padStart(2, '0');
  return { year: String(shifted.getUTCFullYear()), month: pad(shifted.getUTCMonth() + 1), day: pad(shifted.getUTCDate()) };
}

export function formatLibyaDate(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'غير متاح';
  const parts = tripoliParts(date);
  return `${parts.day}/${parts.month}/${parts.year}`;
}

export function libyaDayKey(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = tripoliParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function retainedHistoryDay(now = Date.now()) {
  const [year, month, day] = libyaDayKey(now).split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 7, 1));
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(day, lastDay));
  return libyaDayKey(start.getTime());
}

// Same-timestamp points are representations of one snapshot (stored row, live
// append, duplicate connect snapshot): later values win, but observed marks
// union so an unmarked duplicate cannot erase a qualifying shared snapshot.
export function mergeHistoryPoints(points: HistoryPoint[]): HistoryPoint[] {
  const byTime = new Map<number, HistoryPoint>();
  for (const point of points) {
    const time = Date.parse(point?.time);
    if (!Number.isFinite(time)) continue;
    const existing = byTime.get(time);
    if (!existing || (!existing.observed && !point.observed)) { byTime.set(time, point); continue; }
    byTime.set(time, { ...point, observed: {
      parallel: [...new Set([...(existing.observed?.parallel || []), ...(point.observed?.parallel || [])])],
      official: [...new Set([...(existing.observed?.official || []), ...(point.observed?.official || [])])],
    } });
  }
  return [...byTime.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
}

export function getRateHistory(history: HistoryPoint[], target: { code: string; market: 'official' | 'parallel' }) {
  const points = history.filter(point => !point.observed || point.observed[target.market]?.includes(target.code))
    .map(point => ({ time: point.time, value: Number(
    (target.market === 'official' ? point.ratesOfficial : point.ratesParallel)?.[target.code] ||
    (target.code === 'USD' ? target.market === 'official' ? point.usdOfficial : point.usdParallel : 0)
  ) })).filter(point => Number.isFinite(Date.parse(point.time)) && Date.parse(point.time) <= Date.now() && Number.isFinite(point.value) && point.value > 0)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (target.market !== 'official') return points;
  // Merged history carries official quotes through intraday updates; retain the last available quote per Libya day.
  const days = new Map<string, typeof points[number]>();
  for (const point of points) days.set(libyaDayKey(point.time), point);
  return [...days.values()];
}

export function getDailyRateAverages(points: { time: string; value: number }[]) {
  const days = new Map<string, { time: string; sum: number; count: number }>();
  for (const point of points) {
    const day = libyaDayKey(point.time);
    if (!day || !Number.isFinite(point.value) || point.value <= 0) continue;
    const previous = days.get(day);
    days.set(day, { time: previous && Date.parse(previous.time) > Date.parse(point.time) ? previous.time : point.time,
      sum: (previous?.sum || 0) + point.value, count: (previous?.count || 0) + 1 });
  }
  return [...days.values()].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .map(day => ({ time: day.time, value: day.sum / day.count, count: day.count }));
}
