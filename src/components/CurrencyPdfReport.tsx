import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Area, AreaChart, CartesianGrid, ReferenceDot, XAxis, YAxis } from 'recharts';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { buildCurrencyReport, CurrencyReport, CurrencyReportInput } from '../utils/currencyReport';
import arMain from '../i18n/locales/ar/main';
import arLegal from '../i18n/locales/ar/legal';
import { safeFormatDateTime, safeFormatNumber } from '../i18n/format';
import './currency-pdf-report.css';

const site = 'https://dollar-price-qp14.onrender.com/';

// This report renders in a separate React root (see createCurrencyPdf), outside
// I18nProvider. The caller passes the provider's { t, dir, locale }; without it,
// the active language is resolved from <html lang>, which the provider keeps in
// sync, and that language's dictionaries are loaded directly.
type Dict = Record<string, string>;
export interface CurrencyPdfI18n {
  t: (key: string, vars?: Record<string, string | number>) => string;
  dir: 'rtl' | 'ltr';
  locale: string;
}
const arDict: Dict = { ...arMain, ...arLegal };
let active: { dir: 'rtl' | 'ltr'; locale: string; dict: Dict; externalT?: CurrencyPdfI18n['t'] } =
  { dir: 'rtl', locale: 'ar-LY', dict: arDict };

async function loadActiveLanguage(i18n?: CurrencyPdfI18n) {
  if (i18n) {
    active = { dir: i18n.dir, locale: i18n.locale, dict: arDict, externalT: i18n.t };
    return;
  }
  const lang = document.documentElement.lang?.toLowerCase().split(/[-_]/)[0];
  if (lang !== 'en' && lang !== 'fr') {
    active = { dir: 'rtl', locale: 'ar-LY', dict: arDict };
    return;
  }
  try {
    const [main, legal] = lang === 'en'
      ? await Promise.all([import('../i18n/locales/en/main'), import('../i18n/locales/en/legal')])
      : await Promise.all([import('../i18n/locales/fr/main'), import('../i18n/locales/fr/legal')]);
    active = {
      dir: 'ltr', locale: lang === 'fr' ? 'fr-FR' : 'en-GB',
      dict: { ...main.default, ...legal.default },
    };
  } catch {
    active = { dir: 'rtl', locale: 'ar-LY', dict: arDict };
  }
}

const t = (key: string, vars?: Record<string, string | number>) => {
  if (active.externalT) return active.externalT(key, vars);
  let text = active.dict[key] ?? arDict[key] ?? key;
  if (vars) for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
};
const itemName = (id: string, fallback?: string) => {
  if (active.externalT) {
    const translated = active.externalT(`item.${id}`);
    if (translated !== `item.${id}`) return translated;
    return fallback ?? id.replace(/_/g, ' ');
  }
  return active.dict[`item.${id}`] ?? arDict[`item.${id}`] ?? fallback ?? id.replace(/_/g, ' ');
};
const fmtNumber = (value: number, options?: Intl.NumberFormatOptions) =>
  safeFormatNumber(active.locale, value, options);
const fmtDate = (value: Date, options: Intl.DateTimeFormatOptions) =>
  safeFormatDateTime(active.locale, value, options);

const stamp = (time: string | null | undefined, withTime = false) => time
  ? fmtDate(new Date(time), withTime
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { day: '2-digit', month: '2-digit', year: 'numeric' })
  : t('legal.pdf.unavailable');

// buildCurrencyReport (outside this file) still labels market/range/unit in
// Arabic; map those exact labels to dictionary keys, falling back to the raw
// label if it ever changes.
const RANGE_KEYS: Record<string, string> = {
  'كامل السجل المتاح': 'legal.pdf.rangeAll',
  'آخر 7 أيام تقويمية': 'legal.pdf.rangeOfficial7',
  'آخر 24 ساعة': 'legal.pdf.range24h',
  'آخر 7 أيام': 'legal.pdf.range7d',
};
const UNIT_KEYS: Record<string, string> = {
  'لكل وحدة من العملة': 'legal.pdf.unitPerCurrency',
  'للقطعة': 'legal.pdf.unitPerPiece',
  'لكل غرام': 'legal.pdf.unitPerGram',
};
const rangeLabel = (r: CurrencyReport) => RANGE_KEYS[r.rangeLabel] ? t(RANGE_KEYS[r.rangeLabel]) : r.rangeLabel;
const unitLabel = (r: CurrencyReport) => UNIT_KEYS[r.unit] ? t(UNIT_KEYS[r.unit]) : r.unit;
const marketLabel = (r: CurrencyReport) =>
  t(r.market === 'official' ? 'legal.pdf.marketOfficial' : 'legal.pdf.marketParallel');

const LTR_OVERRIDES = `
  .currency-pdf-page[dir="ltr"] { text-align: left; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-brand > p { text-align: right; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-quote { border-right: 0; border-left: 4px solid #047857; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-quote > div > p,
  .currency-pdf-page[dir="ltr"] .currency-pdf-quote dl,
  .currency-pdf-page[dir="ltr"] .currency-pdf-quote dd { text-align: left; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-movement > div:last-child { text-align: right; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-chart > p { direction: ltr; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-stats > div { border-left: 0; border-right: 1px solid #dce5e4; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-stats > div:first-child { padding-right: 12px; padding-left: 0; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-stats > div:last-child { border-right: 0; }
  .currency-pdf-page[dir="ltr"] .currency-pdf-stats b { text-align: left; }
`;

function ReportPage({ report: r, page, total, children }: { report: CurrencyReport; page: number; total: number; children: React.ReactNode }) {
  return <article className="currency-pdf-page" dir={active.dir}>
    <header className="currency-pdf-brand"><div><img src="/logo.png" width="44" height="44" alt="" /><div><b>{t('legal.pdf.brand')}</b><span>{t('legal.pdf.subtitle')}</span></div></div><p>{t('legal.pdf.reportTitle')}<span>{t('legal.pdf.preparedIn', { date: stamp(r.generatedAt, true) })}</span></p></header>
    <div className="currency-pdf-body">{children}</div>
    <footer className="currency-pdf-footer"><div><b>{t('legal.pdf.brand')}</b><span dir="ltr">dollar-price-qp14.onrender.com</span></div><span>{t('legal.pdf.footerTime', { page: fmtNumber(page), total: fmtNumber(total) })}</span></footer>
  </article>;
}

export function CurrencyPdfReport({ report: r }: { report: CurrencyReport }) {
  const number = (value: number | null | undefined) => value === null || value === undefined
    ? t('legal.pdf.unavailable')
    : fmtNumber(value, { minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals });
  const signed = r.change === null ? '' : fmtNumber(r.change, {
    minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals, signDisplay: 'exceptZero',
  });
  const color = r.change !== null && r.change < 0 ? '#be123c' : '#047857';
  const pages = Math.ceil(r.days.length / 22);
  const chart = r.points.map(point => ({ ...point, time: Date.parse(point.time) }));
  const intraday = r.first && r.last && Date.parse(r.last.time) - Date.parse(r.first.time) < 172800000 && r.market !== 'official';
  const name = itemName(r.code, r.name);
  const unit = unitLabel(r);
  const axisTick = (value: number) => fmtDate(new Date(value), intraday
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { day: '2-digit', month: '2-digit' });
  return <>
    <style>{LTR_OVERRIDES}</style>
    <ReportPage report={r} page={1} total={pages + 1}>
      <div className="currency-pdf-title"><div><p>{marketLabel(r)}</p><h1>{name}</h1></div><b dir="ltr">{r.code}</b></div>
      <section className="currency-pdf-quote"><div><span>{t('legal.pdf.priceAtReport')}</span><p dir="ltr"><strong>{number(r.price)}</strong> <small>{t('legal.pdf.lyd')}</small></p><span>{t('legal.pdf.lydUnit', { unit })}</span></div>
        <dl><div><dt>{t('legal.pdf.lastPriceChange')}</dt><dd dir="ltr">{stamp(r.lastChanged, r.market !== 'official')}</dd></div><div><dt>{t('legal.pdf.dataUpdated')}</dt><dd dir="ltr">{stamp(r.lastUpdated, true)}</dd></div></dl>
      </section>
      <section className="currency-pdf-movement"><div><h2>{t('legal.pdf.movement')}</h2><p>{rangeLabel(r)}</p></div><div><b dir="ltr" style={{ color }}>{r.change === null ? t('legal.pdf.limitedData') : `${signed} ${t('legal.pdf.lyd')}`}</b><span>{r.changePercent === null ? t('legal.pdf.notEnoughReadings') : t('legal.pdf.betweenFirstLast', { percent: `${fmtNumber(r.changePercent, { minimumFractionDigits: r.market === 'official' ? 4 : 2, maximumFractionDigits: r.market === 'official' ? 4 : 2, signDisplay: 'exceptZero' })}%` })}</span></div></section>
      <p className="currency-pdf-period">{r.first ? t('legal.pdf.period', { from: stamp(r.first.time, !!intraday), to: stamp(r.last.time, !!intraday) }) : t('legal.pdf.noHistory')}</p>
      <div className="currency-pdf-chart" dir="ltr">
        {chart.length >= 2 ? <AreaChart width={706} height={232} data={chart} margin={active.dir === 'rtl' ? { top: 12, right: 64, left: 12, bottom: 10 } : { top: 12, right: 12, left: 64, bottom: 10 }}>
          <defs><linearGradient id="currency-pdf-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.18} /><stop offset="100%" stopColor={color} stopOpacity={0.01} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="#dce5e4" strokeDasharray="3 5" />
          <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']} tickFormatter={axisTick} axisLine={false} tickLine={false} minTickGap={55} tick={{ fill: '#52656f', fontSize: 11, fontFamily: 'Arial' }} />
          <YAxis orientation={active.dir === 'rtl' ? 'right' : 'left'} mirror width={64} domain={['auto', 'auto']} tickFormatter={value => fmtNumber(Number(value), { minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals })} axisLine={false} tickLine={false} tick={{ fill: '#52656f', fontSize: 11, fontFamily: 'Arial' }} />
          <Area type={r.market === 'official' ? 'stepAfter' : 'monotoneX'} dataKey="value" stroke={color} strokeWidth={2.5} fill="url(#currency-pdf-fill)" isAnimationActive={false} dot={false} />
          <ReferenceDot x={chart[chart.length - 1].time} y={chart[chart.length - 1].value} r={4} fill={color} stroke="white" strokeWidth={2} />
        </AreaChart> : <p>{chart.length ? t('legal.pdf.oneReading') : t('legal.pdf.noHistoryData')}</p>}
      </div>
      <div className="currency-pdf-stats">{[[t('legal.pdf.high'), r.high], [t('legal.pdf.low'), r.low], [t('legal.pdf.avg'), r.avg]].map(([label, value]) => <div key={label as string}><span>{label}</span><b dir="ltr">{number(value as number | null)} <small>{t('legal.pdf.lyd')}</small></b></div>)}<div><span>{r.market === 'official' ? t('legal.pdf.observedDays') : t('legal.pdf.availableReadings')}</span><b>{fmtNumber(r.points.length)}<small> {t('legal.pdf.duringDays', { count: fmtNumber(r.days.length) })}</small></b></div></div>
      <section className="currency-pdf-reading"><h2>{t('legal.pdf.summaryTitle')}</h2>
        {r.change === null ? <p>{t('legal.pdf.insufficient')}</p> : <p>{t('legal.pdf.summaryLead', { first: number(r.first.value), last: number(r.last.value) })} {r.change === 0 ? t('legal.pdf.summaryUnchanged') : t(r.change > 0 ? 'legal.pdf.summaryDiffUp' : 'legal.pdf.summaryDiffDown', { diff: number(Math.abs(r.change)), unit })} {t('legal.pdf.summaryRange', { low: number(r.low), high: number(r.high) })}</p>}
      </section>
      {r.conversion && <div className="currency-pdf-conversion"><div><h2>{r.isMetal ? t('legal.pdf.conversionMetal') : t('legal.pdf.conversionCurrency')}</h2><span><bdi>{fmtNumber(r.conversion.amount, { maximumFractionDigits: 6 })}</bdi> {r.isMetal ? t(r.unit === 'للقطعة' ? 'legal.pdf.pieceNoun' : 'legal.pdf.gramNoun') : t('legal.pdf.currencyUnit')}</span></div><b dir="ltr">{fmtNumber(r.conversion.total, { minimumFractionDigits: 2, maximumFractionDigits: r.decimals })} <small>{t('legal.pdf.lyd')}</small></b></div>}
      {r.advanced && <p className="currency-pdf-long-range">{t('legal.pdf.longRange', { high: number(r.advanced.resistance), low: number(r.advanced.support), avg: number(r.advanced.ma30) })}</p>}
      <aside className="currency-pdf-method"><b>{t('legal.pdf.aboutNumbers')}</b><p>{r.market === 'official' ? t('legal.pdf.methodOfficial') : t('legal.pdf.methodParallel')} {t('legal.pdf.methodRest')}</p></aside>
    </ReportPage>
    {Array.from({ length: pages }, (_, index) => <ReportPage key={index} report={r} page={index + 2} total={pages + 1}>
      <div className="currency-pdf-title"><div><p>{marketLabel(r)}</p><h1>{t('legal.pdf.dailySummary', { name })}</h1></div><b dir="ltr">{r.code}</b></div>
      <p className="currency-pdf-table-note">{r.market === 'official' ? t('legal.pdf.tableNoteOfficial') : t('legal.pdf.tableNoteParallel')} {t('legal.pdf.tableNotePrices', { unit })}</p>
      <table className={r.market === 'official' ? 'currency-pdf-official-table' : ''}><thead><tr><th>{t('legal.pdf.colDate')}</th>{r.market === 'official' ? <><th>{t('legal.pdf.colOfficialPrice')}</th><th>{t('legal.pdf.colChangePrev')}</th></> : <><th>{t('legal.pdf.colFirst')}</th><th>{t('legal.pdf.colLast')}</th><th>{t('legal.pdf.colLow')}</th><th>{t('legal.pdf.colHigh')}</th><th>{t('legal.pdf.colAvg')}</th><th>{t('legal.pdf.colCount')}</th></>}</tr></thead><tbody>{r.days.slice(index * 22, (index + 1) * 22).map((row, rowIndex) => {
        const previous = r.days[index * 22 + rowIndex - 1];
        const change = previous ? (Math.round(row.last * 10000) - Math.round(previous.last * 10000)) / 10000 : null;
        return <tr key={row.day}><td dir="ltr">{row.day.split('-').reverse().join('/')}</td>{r.market === 'official' ? <><td dir="ltr"><b>{number(row.last)}</b></td><td dir="ltr">{change === null ? t('legal.pdf.unavailable') : fmtNumber(change, { minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals, signDisplay: 'exceptZero' })}</td></> : <>{[row.first, row.last, row.low, row.high, row.avg].map((value, i) => <td dir="ltr" key={i}>{number(value)}</td>)}<td>{fmtNumber(row.count)}</td></>}</tr>;
      })}</tbody></table>
      <p className="currency-pdf-table-note">{t('legal.pdf.tableFooter')}</p>
    </ReportPage>)}
  </>;
}

export async function createCurrencyPdf(input: CurrencyReportInput, signal: AbortSignal, progress: (label: string) => void, i18n?: CurrencyPdfI18n) {
  await loadActiveLanguage(i18n);
  const report = buildCurrencyReport(input);
  signal.throwIfAborted();
  const host = document.createElement('div');
  host.className = 'currency-pdf-render'; host.setAttribute('aria-hidden', 'true'); host.inert = true;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<CurrencyPdfReport report={report} />));
    signal.throwIfAborted();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    doc.setProperties({ title: `${itemName(report.code, report.name)} | ${marketLabel(report)}`, author: t('legal.pdf.brand'), subject: 'Currency price report', creator: 'Dollar Price' });
    const pages = [...host.querySelectorAll<HTMLElement>('.currency-pdf-page')];
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted(); progress(t('legal.pdf.progress', { page: fmtNumber(index + 1), total: fmtNumber(pages.length) }));
      const body = page.querySelector<HTMLElement>('.currency-pdf-body')!;
      if (body.scrollHeight > body.clientHeight + 2) throw new Error(t('legal.pdf.formatError'));
      const canvas = await html2canvas(page, { scale: 1.6, backgroundColor: '#ffffff', logging: false, useCORS: false, imageTimeout: 5000,
        windowWidth: 1024, windowHeight: 1280, scrollX: 0, scrollY: 0 });
      try {
        signal.throwIfAborted();
        if (index) doc.addPage();
        doc.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
        doc.link(12, 278, 186, 14, { url: site });
      } finally { canvas.width = 0; canvas.height = 0; }
    }
    signal.throwIfAborted();
    const file = new File([doc.output('blob')], `dinar-${report.code.replace(/[^a-z0-9_-]/gi, '_')}-${report.market}-${libyaFileDate(report.generatedAt)}.pdf`, { type: 'application/pdf' });
    return { file, generatedAt: report.generatedAt };
  } finally { root.unmount(); host.remove(); }
}

function libyaFileDate(time: string) {
  return safeFormatDateTime('en-GB', time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' })
    .split('/').reverse().join('-');
}
