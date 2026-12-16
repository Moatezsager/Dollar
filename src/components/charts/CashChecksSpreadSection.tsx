import React, { useEffect, useId, useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownRight, ArrowUpRight, Banknote, Calculator, ChartNoAxesCombined, ChevronDown, Clock3, DollarSign, Landmark, List, Minus, Scale, WifiOff } from 'lucide-react';
import { HistoryPoint, Rates } from '../../types/rates';
import { buildSpreadModel, compareSpreadAmount, SPREAD_MAX_AMOUNT, SpreadBin, SpreadMetric, spreadNumber, SpreadRange, spreadReading } from '../../utils/cashChecksSpread';
import { useI18n } from '../../i18n';
import '../../styles/cash-checks-spread.css';

interface Props { history: HistoryPoint[]; rates: Rates | null; isOffline?: boolean }
const ranges = [{ value: 1, label: 'secondary.spread.today' }, { value: 7, label: 'chart.7d' }, { value: 30, label: 'chart.30d' }] as const;
const metrics = [{ value: 'gap', label: 'secondary.spread.metricGap' }, { value: 'premium', label: 'secondary.spread.metricPremium' }, { value: 'prices', label: 'secondary.spread.metricPrices' }] as const;

function BinTooltip({ bin, range }: { bin: SpreadBin; range: SpreadRange }) {
  const { t, dir, formatNumber, formatDateTime } = useI18n();
  if (!bin.count) return null;
  const date = formatDateTime(bin.time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = formatDateTime(bin.time, { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return <div className="spread-tooltip" dir={dir}>
    <strong>{range === 1 ? t('secondary.spread.hourAt', { date, time }) : date}</strong>
    <span>{range === 1 ? t('secondary.spread.hourlyAvgCount', { count: formatNumber(bin.count) }) : t('secondary.spread.dailyAvgCount', { count: formatNumber(bin.count) })}</span>
    <dl>
      <div><dt>{t('secondary.common.cash')}</dt><dd dir="ltr">{spreadNumber(bin.cash!)} {t('common.lyd')}</dd></div>
      <div><dt>{t('secondary.common.cheques')}</dt><dd dir="ltr">{spreadNumber(bin.checks!)} {t('common.lyd')}</dd></div>
      <div><dt>{t('secondary.common.gap')}</dt><dd dir="ltr">{spreadNumber(bin.gap!, true)} {t('common.lyd')}</dd></div>
      <div><dt>{t('secondary.spread.premium')}</dt><dd dir="ltr">{spreadNumber(bin.premium!, true)}%</dd></div>
    </dl>
  </div>;
}

export function CashChecksSpreadSection({ history, rates, isOffline = false }: Props) {
  const { t, dir, formatNumber, formatDateTime } = useI18n();
  const fmtDate = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' });
  const fmtDayMonth = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit' });
  const fmtTime = (time: number) => formatDateTime(time, { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const moment = (time: number) => `${fmtDate(time)} · ${fmtTime(time)}`;
  const [range, setRange] = useState<SpreadRange>(30);
  const [metric, setMetric] = useState<SpreadMetric>('prices');
  const [amount, setAmount] = useState('1000');
  const fillId = useId();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const updateClock = () => { if (document.visibilityState !== 'hidden') setNow(Date.now()); };
    const timer = setInterval(updateClock, 60000);
    document.addEventListener('visibilitychange', updateClock);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', updateClock); };
  }, []);
  const model = useMemo(() => buildSpreadModel(history, rates, range, Math.max(now, Date.now())), [history, rates, range, now]);
  const reading = useMemo(() => spreadReading(model, t), [model, t]);
  const { latest, first, last, reference } = model;
  const comparison = useMemo(() => compareSpreadAmount(latest, amount), [latest, amount]);
  const amountError = amount !== '' && latest !== null && comparison === null;
  const amountDirection = !comparison ? '' : Math.abs(comparison.gap) < 0.00000001 ? t('secondary.spread.sameEquivalent') : comparison.gap > 0 ? t('secondary.spread.chequeEquivalentHigher') : t('secondary.spread.chequeEquivalentLower');
  const validBins = model.bins.filter(bin => bin.count);
  const observationDots = validBins.length < 3 || model.bins.some(bin => !bin.count)
    ? { r: 3, fill: 'var(--surface)', strokeWidth: 2 } : false;
  const chartValues = validBins.flatMap(bin => metric === 'prices' ? [bin.cash!, bin.checks!] : [bin[metric]!]);
  const axisSpan = chartValues.length ? metric === 'prices' ? Math.max(...chartValues) - Math.min(...chartValues) : Math.max(...chartValues.map(Math.abs)) : 1;
  const axisDigits = Math.max(2, Math.min(6, Math.ceil(-Math.log10(axisSpan || 1)) + 1));
  const status = isOffline ? t('secondary.spread.statusOffline') : model.pending ? t('secondary.spread.statusPending') : model.stale ? t('secondary.spread.statusStale') : t('secondary.spread.statusLatestShared');
  const StatusIcon = isOffline ? WifiOff : Clock3;
  const TrendIcon = model.change == null || Math.abs(model.change) < 0.00000001 ? Minus : model.change > 0 ? ArrowUpRight : ArrowDownRight;
  const positionLabel = { above: t('secondary.spread.positionAbove'), below: t('secondary.spread.positionBelow'), within: t('secondary.spread.positionWithin'), insufficient: t('secondary.spread.positionInsufficient') }[model.position];
  const plottedLabel = range === 1 ? t('secondary.spread.hourlyAverages') : t('secondary.spread.dailyAverages');
  const chartLabel = metric === 'prices' ? t('secondary.spread.chartPrices') : metric === 'premium' ? t('secondary.spread.chartPremium') : t('secondary.spread.chartGap');

  return <section className="cash-spread" aria-labelledby="spread-heading">
    <header className="spread-heading">
      <div className="spread-heading-copy"><span className="spread-eyebrow"><DollarSign size={17} aria-hidden="true" />{t('secondary.spread.eyebrow')}</span>
        <h3 id="spread-heading">{t('secondary.spread.title')}</h3><p>{t('secondary.spread.subtitle')}</p></div>
      <div className={`spread-status ${model.stale || model.pending || isOffline ? 'is-caution' : ''}`} role="status">
        <StatusIcon size={15} aria-hidden="true" /><span>{latest ? status : t('secondary.spread.noSharedSnapshot')}</span>
        {latest && <time dateTime={new Date(latest.time).toISOString()}>{moment(latest.time)}</time>}
      </div>
    </header>

    {(isOffline || model.stale || model.pending) && latest && <p className="spread-notice">
      {isOffline ? t('secondary.spread.noticeOffline')
        : model.pending ? t('secondary.spread.noticePending')
        : t('secondary.spread.noticeStale')}
      {model.pending && isOffline ? t('secondary.spread.noticePendingOffline') : ''}
    </p>}

    {latest ? <>
      <div className="spread-overview">
        <dl className="spread-quote spread-quote-cash"><dt><Banknote size={18} aria-hidden="true" />{t('secondary.analysis.usdCash')}</dt>
          <dd><div><strong dir="ltr">{spreadNumber(latest.cash)}</strong><span>{t('common.lyd')}</span></div><small>{t('secondary.spread.perOneDollar')}</small></dd></dl>
        <dl className="spread-quote spread-quote-checks"><dt><Landmark size={18} aria-hidden="true" />{t('secondary.analysis.usdCheques')}</dt>
          <dd><div><strong dir="ltr">{spreadNumber(latest.checks)}</strong><span>{t('common.lyd')}</span></div><small>{t('secondary.spread.perOneDollar')}</small></dd></dl>
        <div className="spread-main-value"><span><Scale size={16} aria-hidden="true" />{t('secondary.spread.gapPerDollarLong')}</span><div><strong dir="ltr">{spreadNumber(latest.gap, true)}</strong><span>{t('common.lyd')}</span></div>
          <p><b dir="ltr">{spreadNumber(latest.premium, true)}%</b><span>{t('secondary.spread.ofCashPrice')}</span></p>
          <h4>{reading.headline}</h4></div>
      </div>
      <section className="spread-amount-tool" aria-labelledby="spread-amount-heading">
        <h4 id="spread-amount-heading"><Calculator size={19} aria-hidden="true" />{t('secondary.spread.calculateNow')}</h4>
        <div className="spread-amount-body">
          <div className="spread-amount-field">
            <label htmlFor="spread-amount">{t('secondary.spread.amountUsd')}</label>
            <div><input id="spread-amount" type="number" inputMode="decimal" dir="ltr" min="0" max={SPREAD_MAX_AMOUNT} step="any"
              value={amount} onChange={event => setAmount(event.target.value)} placeholder="0" aria-invalid={amountError}
              aria-describedby={amountError ? 'spread-amount-error spread-amount-note' : 'spread-amount-note'} /><span aria-hidden="true">USD</span></div>
          </div>
          <dl className="spread-amount-results" aria-label={t('secondary.spread.amountResult')}>
            <div><dt><Banknote size={15} aria-hidden="true" />{t('secondary.spread.cashEquivalent')}</dt><dd><strong dir="ltr">{comparison ? spreadNumber(comparison.cash) : '—'}</strong><span>{t('common.lyd')}</span></dd></div>
            <div><dt><Landmark size={15} aria-hidden="true" />{t('secondary.spread.chequeEquivalent')}</dt><dd><strong dir="ltr">{comparison ? spreadNumber(comparison.checks) : '—'}</strong><span>{t('common.lyd')}</span></dd></div>
            <div className="spread-amount-difference" role="status" aria-live="polite" aria-atomic="true"><dt>{t('secondary.spread.yourGap')}</dt><dd><strong dir="ltr">{comparison ? spreadNumber(comparison.gap, true) : '—'}</strong><span>{t('common.lyd')}</span></dd>
              <span>{comparison ? amountDirection : t('secondary.spread.enterAmount')}</span></div>
          </dl>
        </div>
        {amountError && <p id="spread-amount-error" className="spread-amount-error" role="alert">{t('secondary.spread.amountError')}</p>}
        <p id="spread-amount-note">{t('secondary.spread.amountNote')}</p>
      </section>
    </> : <div className="spread-empty" role="status"><Scale size={30} aria-hidden="true" /><h4>{reading.headline}</h4><p>{reading.detail}</p></div>}

    <div className="spread-period-toolbar">
      <h4><Scale size={18} aria-hidden="true" />{t('secondary.spread.periodSummary')}</h4>
      <div className="spread-segmented" role="group" aria-label={t('secondary.spread.periodLabel')}>{ranges.map(item => <button key={item.value}
        aria-pressed={range === item.value} onClick={() => setRange(item.value)}>{t(item.label)}</button>)}</div>
    </div>
    {latest && <div className="spread-reading">
      <p><strong>{t('secondary.spread.gapMovement')}</strong>{reading.movement}</p>
      {reading.priceMovement && <p>{reading.priceMovement}</p>}
    </div>}

    <div className="spread-chart-toolbar">
      <div><h4>{chartLabel}</h4><span>{t('secondary.spread.plottedLibya', { label: plottedLabel })}</span></div>
      <div className="spread-controls">
        <div className="spread-segmented spread-metrics" role="group" aria-label={t('secondary.spread.chartView')}>{metrics.map(item => <button key={item.value}
          aria-pressed={metric === item.value} onClick={() => setMetric(item.value)}>{t(item.label)}</button>)}</div>
      </div>
    </div>

    <div className="spread-chart market-chart" role="group" aria-label={chartLabel}>
      {validBins.length ? <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={model.bins} accessibilityLayer margin={{ top: 22, right: 8, bottom: 8, left: 8 }}>
          <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--positive)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--positive)" stopOpacity={0.01} /></linearGradient></defs>
          <CartesianGrid stroke="var(--line)" strokeDasharray="2 6" vertical={false} />
          <XAxis dataKey="time" type="number" scale="time" domain={['dataMin', 'dataMax']} axisLine={false} tickLine={false}
            minTickGap={36} tickMargin={10} padding={{ left: 10, right: 10 }} tick={{ fill: 'var(--muted-ink)', fontSize: 12 }} tickFormatter={time => range === 1 ? fmtTime(time) : fmtDayMonth(time)} />
          <YAxis orientation={dir === 'rtl' ? 'right' : 'left'} width={axisDigits > 3 ? 88 : metric === 'premium' ? 76 : 66} tickCount={4} tickMargin={8} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted-ink)', fontSize: 12 }}
            domain={metric === 'prices' ? ['auto', 'auto'] : [(min: number) => Math.min(0, min), 'auto']}
            tickFormatter={value => `${Number(value).toFixed(axisDigits)}${metric === 'premium' ? '%' : ''}`} />
          {metric !== 'prices' && <ReferenceLine y={0} stroke="var(--muted-ink)" strokeOpacity={0.5} />}
          {metric !== 'prices' && reference && <ReferenceLine y={reference[metric]} stroke="var(--gold)" strokeDasharray="4 4" ifOverflow="extendDomain" />}
          <Tooltip content={({ active, payload }) => active && payload?.[0]?.payload ? <BinTooltip bin={payload[0].payload as SpreadBin} range={range} /> : null} />
          {metric === 'prices' ? <>
            <Line dataKey="cash" name={t('secondary.common.cash')} stroke="var(--positive)" strokeWidth={2.8} type="monotoneX" strokeLinecap="round" strokeLinejoin="round" connectNulls={false} dot={observationDots} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 3 }} isAnimationActive={false} />
            <Line dataKey="checks" name={t('secondary.common.cheques')} stroke="var(--official)" strokeWidth={2.8} strokeDasharray="6 4" type="monotoneX" strokeLinecap="round" strokeLinejoin="round" connectNulls={false} dot={observationDots} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 3 }} isAnimationActive={false} />
          </> : <Area dataKey={metric} name={metric === 'gap' ? t('secondary.common.gap') : t('secondary.spread.premiumShort')} stroke="var(--positive)" fill={`url(#${fillId})`}
            strokeWidth={2.8} type="monotoneX" strokeLinecap="round" strokeLinejoin="round" connectNulls={false} dot={observationDots} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 3 }} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer> : <div className="spread-empty"><ChartNoAxesCombined size={28} aria-hidden="true" /><h4>{t('secondary.spread.noSnapshotsPeriod')}</h4><p>{t('secondary.spread.noSnapshotsNote')}</p></div>}
    </div>
    <div className="spread-chart-caption">
      <div className="spread-legend">{metric === 'prices' ? <><span><i className="cash-line" />{t('secondary.common.cash')}</span><span><i className="checks-line" />{t('secondary.common.cheques')}</span></>
        : <><span><i className="cash-line" />{metric === 'gap' ? t('secondary.spread.avgGap') : t('secondary.spread.avgPremium')}</span>{reference && <span><i className="reference-line" />{t('secondary.spread.previousMedian')}</span>}</>}</div>
      <span>{t('secondary.spread.observedDays', { days: formatNumber(model.observedDays), range: formatNumber(range), count: formatNumber(model.selected.length) })}</span>
    </div>

    <details className="spread-insights"><summary><ChartNoAxesCombined size={18} aria-hidden="true" /><span>{t('secondary.spread.periodDetails')}</span><ChevronDown size={17} aria-hidden="true" /></summary>
    <dl className="spread-statistics">
      {[
        { label: t('secondary.spread.maxGap'), value: model.max }, { label: t('secondary.spread.minGap'), value: model.min },
        { label: t('secondary.spread.dailyMeanGap'), value: model.meanGap }, { label: t('secondary.spread.gapChange'), value: model.change },
      ].map((stat, index) => <div key={stat.label}><dt>{stat.label}</dt><dd>{index === 3 && stat.value !== null && <TrendIcon size={17} aria-hidden="true" />}
        <strong dir="ltr">{stat.value === null ? '—' : spreadNumber(stat.value, index === 3)}</strong><span>{t('secondary.common.lydPerUsd')}</span></dd></div>)}
    </dl>
    {first && last && <p className="spread-period">{t('secondary.spread.observedPeriod', { from: moment(first.time), to: moment(last.time) })}</p>}

    <div className="spread-reference">
      <div><ChartNoAxesCombined size={18} aria-hidden="true" /><h4>{t('secondary.spread.comparePrevious')}</h4><span>{positionLabel}</span></div>
      <p>{reading.comparison}</p>
      {reference && <p>{t('secondary.spread.medianNote', { value: spreadNumber(reference.premium) })}</p>}
    </div>
    </details>

    {validBins.length > 0 && <details className="spread-records"><summary><List size={18} aria-hidden="true" /><span>{t('secondary.spread.comparisonRecord')}</span><small>{range === 1 ? t('secondary.spread.observedHours', { count: formatNumber(validBins.length) }) : t('secondary.spread.observedDaysCount', { count: formatNumber(validBins.length) })}</small><ChevronDown size={17} aria-hidden="true" /></summary>
      <div className="spread-table-wrap"><table><caption>{t('secondary.spread.tableCaption', { label: plottedLabel })}</caption>
        <thead><tr><th scope="col">{range === 1 ? t('secondary.common.hour') : t('secondary.common.date')}</th><th scope="col">{t('secondary.common.cash')}</th><th scope="col">{t('secondary.common.cheques')}</th><th scope="col">{t('secondary.spread.gapLyd')}</th><th scope="col">{t('secondary.spread.premiumShort')}</th></tr></thead>
        <tbody>{[...validBins].reverse().map(bin => <tr key={bin.time}><th scope="row"><time dateTime={new Date(bin.time).toISOString()}>{range === 1 ? fmtTime(bin.time) : fmtDate(bin.time)}</time></th>
          <td dir="ltr">{spreadNumber(bin.cash!)}</td><td dir="ltr">{spreadNumber(bin.checks!)}</td><td dir="ltr">{spreadNumber(bin.gap!, true)}</td><td dir="ltr">{spreadNumber(bin.premium!, true)}%</td></tr>)}</tbody>
      </table></div>
    </details>}

    <details className="spread-methodology"><summary><Scale size={17} aria-hidden="true" />{t('secondary.spread.methodTitle')}<ChevronDown size={17} aria-hidden="true" /></summary>
      <div><p><strong>{t('secondary.spread.method1Strong')}</strong> {t('secondary.spread.method1')}</p>
        <p><strong>{t('secondary.spread.method2Strong')}</strong> {t('secondary.spread.method2')}</p>
        <p>{t('secondary.spread.method3')}</p>
        <p>{t('secondary.spread.method4')}</p>
        <p>{t('secondary.spread.method5')}</p>
        <p>{t('secondary.spread.method6')}</p>
        <p>{t('secondary.spread.method7')}</p></div>
    </details>
  </section>;
}
