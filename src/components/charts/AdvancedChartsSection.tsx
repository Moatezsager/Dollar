import React, { useId, useMemo, useEffect } from "react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip } from "recharts";
import { ChartNoAxesCombined, TrendingUp, TrendingDown, Minus, List, ChevronDown, Scale } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { HistoryPoint, Rates } from "../../types/rates";
import { FlagIcon } from "../FlagIcon";
import { getDailyRateAverages, libyaDayKey } from '../../utils/rateHistory';
import { useI18n } from '../../i18n';
import { CashChecksSpreadSection } from './CashChecksSpreadSection';
import { PriceChartTooltip } from './PriceChartTooltip';

interface AdvancedChartsSectionProps {
  activeTab: string;
  view: 'prices' | 'spread';
  setView: (view: 'prices' | 'spread') => void;
  chartAnalysisCurrency: string;
  setChartAnalysisCurrency: (curr: string) => void;
  chartAnalysisRange: '1w' | '1m' | '6m' | '1y' | 'all';
  setChartAnalysisRange: (range: '1w' | '1m' | '6m' | '1y' | 'all') => void;
  history: HistoryPoint[];
  rates: Rates | null;
  isOffline: boolean;
}

const currencies = [
  { id: 'USD_CASH', label: 'secondary.analysis.usdCash', flag: 'us' },
  { id: 'USD_CHECKS', label: 'secondary.analysis.usdCheques', flag: 'us' },
  { id: 'EUR', label: 'item.EUR', flag: 'eu' },
  { id: 'GOLD_SCRAP_18', label: 'item.GOLD_SCRAP_18', flag: 'gold' },
];
const ranges = [
  { id: '1w', label: 'secondary.analysis.week', days: 7 },
  { id: '1m', label: 'secondary.analysis.month', days: 30 },
  { id: '6m', label: 'secondary.analysis.sixMonths', days: 180 },
  { id: '1y', label: 'secondary.analysis.year', days: 365 },
  { id: 'all', label: 'secondary.common.all', days: Infinity },
] as const;

export const AdvancedChartsSection: React.FC<AdvancedChartsSectionProps> = ({
  activeTab, view, setView, chartAnalysisCurrency, setChartAnalysisCurrency,
  chartAnalysisRange, setChartAnalysisRange, history, rates, isOffline,
}) => {
  const { t, dir, formatNumber, formatDateTime } = useI18n();
  const fmtDate = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' });
  const fmtDayMonth = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit' });
  const fmtTime = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const observationDate = (time: number) => `${fmtDate(time)} · ${fmtTime(time)}`;
  const reducedMotion = useReducedMotion();
  const fillId = useId();
  useEffect(() => {
    document.getElementById('charts-section')?.scrollIntoView({ block: 'start' });
    document.getElementById(`analysis-tab-${view}`)?.focus({ preventScroll: true });
  }, [view]);
  const currency = currencies.find(item => item.id === chartAnalysisCurrency) || currencies[0];
  const data = useMemo(() => {
    const days = ranges.find(item => item.id === chartAnalysisRange)?.days ?? Infinity;
    const cutoff = days === Infinity ? 0 : chartAnalysisRange === '1w' ? Date.now() - days * 86400000
      : Date.parse(`${libyaDayKey(Date.now() - days * 86400000)}T00:00:00+02:00`);
    const codes = chartAnalysisCurrency === 'USD_CASH' ? ['USD'] : chartAnalysisCurrency === 'USD_CHECKS'
      ? ['USD_CHECKS', 'USD_JBANK', 'USD_NCB'] : [chartAnalysisCurrency];
    return history.filter(point => !point.observed || codes.some(code => point.observed.parallel.includes(code))).map(point => {
      const time = Date.parse(point.time);
      const value = chartAnalysisCurrency === 'USD_CASH' ? point.usdParallel || point.ratesParallel?.USD :
        chartAnalysisCurrency === 'USD_CHECKS' ? point.ratesParallel?.USD_CHECKS || point.ratesParallel?.USD_JBANK || point.ratesParallel?.USD_NCB :
        point.ratesParallel?.[chartAnalysisCurrency];
      return { time, value };
    }).filter((point): point is { time: number; value: number } =>
      Number.isFinite(point.time) && point.time >= cutoff && point.time <= Date.now() && typeof point.value === 'number' && Number.isFinite(point.value) && point.value > 0
    ).sort((a, b) => a.time - b.time);
  }, [history, chartAnalysisCurrency, chartAnalysisRange]);
  const daily = chartAnalysisRange !== '1w';
  const chartData = useMemo(() => daily ? getDailyRateAverages(data.map(point => ({ time: new Date(point.time).toISOString(), value: point.value })))
    .map(point => ({ ...point, time: Date.parse(point.time) })) : data, [data, daily]);
  const first = data[0];
  const last = data[data.length - 1];
  const change = first && last ? last.value - first.value : 0;
  const changePercent = first ? change / first.value * 100 : 0;
  const trendColor = change > 0 ? 'var(--positive)' : change < 0 ? 'var(--negative)' : 'var(--official)';
  const TrendIcon = change > 0 ? TrendingUp : change < 0 ? TrendingDown : Minus;
  const intraday = first && last && last.time - first.time < 86400000 * 2;
  const statistics = data.reduce((result, point) => ({
    min: Math.min(result.min, point.value), max: Math.max(result.max, point.value), sum: result.sum + point.value,
  }), { min: Infinity, max: -Infinity, sum: 0 });
  const unit = chartAnalysisCurrency === 'GOLD_SCRAP_18' ? t('secondary.common.lydPerGram') : t('common.lyd');

  return (
    <section id="charts-section" className={`analysis-section ${activeTab === 'charts' ? '' : 'hidden md:block'}`}>
      <div className="analysis-heading">
        <span><ChartNoAxesCombined size={22} aria-hidden="true" /></span>
        <div><h2>{t('secondary.analysis.title')}</h2><p>{t('secondary.analysis.subtitle')}</p></div>
      </div>

      <div className="analysis-views" role="tablist" aria-label={t('secondary.analysis.sections')} onKeyDown={event => {
        const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
        const index = view === 'prices' ? 0 : 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 1 - index : -1;
        if (next < 0) return;
        event.preventDefault(); setView(next === 0 ? 'prices' : 'spread'); tabs[next].focus();
      }}>
        {[{ id: 'prices', label: 'secondary.analysis.priceMovementTab', Icon: ChartNoAxesCombined }, { id: 'spread', label: 'secondary.analysis.cashChequesTab', Icon: Scale }].map(item => <button key={item.id}
          id={`analysis-tab-${item.id}`} role="tab" aria-selected={view === item.id} aria-controls={`analysis-panel-${item.id}`}
          tabIndex={view === item.id ? 0 : -1} onClick={() => setView(item.id as 'prices' | 'spread')}>
          <item.Icon size={17} aria-hidden="true" />{t(item.label)}
        </button>)}
      </div>

      <div id="analysis-panel-prices" role="tabpanel" aria-labelledby="analysis-tab-prices" hidden={view !== 'prices'}>

      <div className="analysis-toolbar">
        <div className="analysis-currencies" role="group" aria-label={t('secondary.analysis.currency')}>
          {currencies.map(item => (
            <button key={item.id} aria-pressed={chartAnalysisCurrency === item.id} onClick={() => setChartAnalysisCurrency(item.id)}>
              <span aria-hidden="true"><FlagIcon flagCode={item.flag} name={t(item.label)} className="w-7 h-6" /></span>
              <span>{t(item.label)}</span>
            </button>
          ))}
        </div>
        <div className="analysis-ranges" role="group" aria-label={t('secondary.analysis.period')}>
          {ranges.map(range => (
            <button key={range.id} aria-pressed={chartAnalysisRange === range.id} onClick={() => setChartAnalysisRange(range.id)}>
              {t(range.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="analysis-summary">
        <div>
          <h3>{t(currency.label)}</h3>
          <div className="analysis-latest"><strong dir="ltr">{last ? last.value.toFixed(2) : '—'}</strong><span>{unit}</span></div>
          {last && <p>{t('secondary.analysis.lastReading', { time: observationDate(last.time) })}</p>}
        </div>
        <div className="analysis-period">
          {data.length >= 2 && (
            <div className="analysis-trend" style={{ color: trendColor }}>
              <TrendIcon size={18} aria-hidden="true" />
              <strong dir="ltr">{changePercent > 0 ? '+' : ''}{changePercent.toFixed(2)}%</strong>
              <span>{change > 0 ? t('secondary.analysis.rise') : change < 0 ? t('secondary.analysis.fall') : t('secondary.analysis.steady')}</span>
            </div>
          )}
          <p>{t('secondary.analysis.inPeriod')}</p>
          {first && last && <span>{fmtDate(first.time)} — {fmtDate(last.time)}</span>}
        </div>
      </div>

      <div className="analysis-chart market-chart" role="group" aria-label={t('secondary.analysis.chartOf', { name: t(currency.label) })}>
        {chartData.length >= 2 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} accessibilityLayer margin={{ top: 20, right: 8, left: 8, bottom: 8 }}>
              <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={trendColor} stopOpacity={0.2} /><stop offset="100%" stopColor={trendColor} stopOpacity={0.01} /></linearGradient></defs>
              <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']} scale="time"
                tick={{ fill: 'var(--muted-ink)', fontSize: 12 }} tickFormatter={time => !daily && intraday ? fmtTime(time) : fmtDayMonth(time)}
                minTickGap={36} tickMargin={10} padding={{ left: 10, right: 10 }} axisLine={false} tickLine={false} />
              <YAxis domain={['auto', 'auto']} orientation={dir === 'rtl' ? 'right' : 'left'} tickCount={4} tickMargin={8} tick={{ fill: 'var(--muted-ink)', fontSize: 12 }}
                tickFormatter={value => Number(value).toFixed(2)} axisLine={false} tickLine={false} width={64} />
              <CartesianGrid strokeDasharray="2 6" stroke="var(--line)" vertical={false} />
              <Tooltip content={({ active, payload }) => <PriceChartTooltip active={active} payload={payload} caption={daily ? t('secondary.analysis.dayAverage') : t(currency.label)} unit={unit} color={trendColor} daily={daily} />} />
              <Area type="monotoneX" dataKey="value" stroke={trendColor} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" connectNulls={false}
                fill={`url(#${fillId})`} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 3 }} isAnimationActive={!reducedMotion} animationDuration={350} />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="analysis-empty" role="status">
            <ChartNoAxesCombined size={28} aria-hidden="true" />
            <p>{history.length ? t('secondary.analysis.insufficient') : t('secondary.analysis.noHistoryYet')}</p>
          </div>
        )}
      </div>

      {daily && chartData.length > 0 && <p className="text-xs text-[var(--muted-ink)]">{t('secondary.analysis.dailyAverages', { count: formatNumber(chartData.length) })}</p>}

      <dl className="analysis-statistics">
        {[
          { label: t('secondary.common.highestPrice'), value: statistics.max },
          { label: t('secondary.common.lowestPrice'), value: statistics.min },
          { label: t('secondary.common.avgReadings'), value: statistics.sum / data.length },
          { label: t('secondary.common.change'), value: change },
        ].map((stat, index) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd style={index === 3 && data.length >= 2 ? { color: trendColor } : undefined}>
              <strong dir="ltr">{data.length && (index !== 3 || data.length >= 2) ? `${index === 3 && change > 0 ? '+' : ''}${stat.value.toFixed(2)}` : '—'}</strong>
              <span>{unit}</span>
            </dd>
          </div>
        ))}
      </dl>

      {data.length > 0 && (
        <details className="analysis-records">
          <summary><List size={18} aria-hidden="true" />{t('secondary.common.historicalReadings')} <span>{t('secondary.analysis.readingsCount', { count: formatNumber(data.length) })}</span><ChevronDown size={16} aria-hidden="true" /></summary>
          <table>
            <caption>{t('secondary.analysis.latestReadings', { count: formatNumber(Math.min(data.length, 20)) })}</caption>
            <thead><tr><th scope="col">{t('secondary.common.dateTime')}</th><th scope="col">{t('secondary.analysis.priceUnit', { unit })}</th></tr></thead>
            <tbody>{data.slice(-20).reverse().map((point, index) => (
              <tr key={`${point.time}-${index}`}>
                <td><time dateTime={new Date(point.time).toISOString()}>{observationDate(point.time)}</time></td>
                <td><span dir="ltr">{point.value.toFixed(2)}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </details>
      )}
      </div>
      <div id="analysis-panel-spread" role="tabpanel" aria-labelledby="analysis-tab-spread" hidden={view !== 'spread'}>
        {view === 'spread' && <CashChecksSpreadSection history={history} rates={rates} isOffline={isOffline} />}
      </div>
    </section>
  );
};
