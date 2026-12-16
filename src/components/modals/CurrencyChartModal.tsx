import React, { useEffect, useId, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip } from "recharts";
import { ArrowUpRight, ArrowDownRight, Minus, X, Calculator, CheckCircle2, Copy, Share2, ChartNoAxesCombined, FileDown, Download, LoaderCircle, ExternalLink } from "lucide-react";
import { Rates, CURRENCIES, METAL_IDS } from "../../types/rates";
import { FlagIcon } from "../FlagIcon";
import { useDialogAccessibility } from "../../hooks/useDialogAccessibility";
import { PriceChartTooltip } from '../charts/PriceChartTooltip';
import { useI18n } from '../../i18n';


interface CurrencyChartModalProps {
  selectedRate: { code: string; name: string; market: 'official' | 'parallel' } | null;
  setSelectedRate: (rate: { code: string; name: string; market: 'official' | 'parallel' } | null) => void;
  rates: Rates | null;
  configTerms: any[];
  chartData: { time: string; value: number }[];
  chartStats: { max: number; min: number; avg: number; isUp: boolean; change: number; changePercent: number };
  advancedStats: { ma30: number; support: number; resistance: number };
  chartRange: '24h' | '7d' | 'all';
  setChartRange: (range: '24h' | '7d' | 'all') => void;
  triggerHaptic: (pattern?: number | number[]) => void;
}

export const CurrencyChartModal: React.FC<CurrencyChartModalProps> = ({
  selectedRate, setSelectedRate, rates, configTerms, chartData, chartStats,
  advancedStats, chartRange, setChartRange, triggerHaptic,
}) => {
  const { t, dir, locale, itemName, formatNumber, formatDateTime } = useI18n();
  const fmtDate = (value: string | number) => formatDateTime(value, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric' });
  const fmtDateTime = (value: string | number) => formatDateTime(value, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtTime = (value: string | number) => formatDateTime(value, { dateStyle: undefined, timeStyle: undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtDayMonth = (value: string | number) => formatDateTime(value, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit' });
  const [amount, setAmount] = useState('100');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [showHistoryTable, setShowHistoryTable] = useState(false);
  const [pdf, setPdf] = useState<{ file: File; url: string; generatedAt: string } | null>(null);
  const [pdfProgress, setPdfProgress] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  const sharePending = useRef(false);
  const fillId = useId();
  const dialogRef = useDialogAccessibility(!!selectedRate, () => setSelectedRate(null));
  useEffect(() => {
    setCopied(false); setCopyError(false); setShowHistoryTable(false); setAmount('100');
  }, [selectedRate?.code, selectedRate?.market]);
  useEffect(() => {
    setPdf(null); setPdfError(''); setShareMessage(''); setPdfProgress('');
    return () => { exportRequest.current?.abort(); exportRequest.current = null; };
  }, [selectedRate?.code, selectedRate?.market, chartRange]);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);
  let canSharePdf = false;
  try { canSharePdf = !!pdf && !!navigator.share && !!navigator.canShare?.({ files: [pdf.file] }); } catch { /* Download remains available. */ }

  const preparePdf = async () => {
    if (!selectedRate || !rates || exportRequest.current || sharePending.current) return;
    const input = {
      ...selectedRate, price: rates[selectedRate.market][selectedRate.code],
      lastUpdated: rates.lastUpdated, lastChanged: rates.lastChanged?.[selectedRate.market]?.[selectedRate.code],
      range: chartRange, points: chartData.map(point => ({ ...point })),
      amount: amount.trim() ? Number(amount) : null, advanced: { ...advancedStats },
    };
    const controller = new AbortController(); exportRequest.current = controller;
    triggerHaptic(8); setPdfProgress(t('secondary.detail.preparingReport')); setPdfError(''); setShareMessage('');
    try {
      // Freeze the selected price and history before loading the export-only code.
      const { createCurrencyPdf } = await import('../CurrencyPdfReport');
      const result = await createCurrencyPdf(input, controller.signal, label => { if (!controller.signal.aborted) setPdfProgress(label); }, { t, dir, locale });
      if (!controller.signal.aborted) setPdf({ ...result, url: URL.createObjectURL(result.file) });
    } catch (error) {
      if (!controller.signal.aborted) setPdfError(error instanceof Error && error.message !== 'لا يتوفر سعر صالح لإعداد التقرير.' ? error.message : t(error instanceof Error ? 'secondary.report.noValidPrice' : 'secondary.detail.reportFailed'));
    } finally {
      if (exportRequest.current === controller) { exportRequest.current = null; setPdfProgress(''); }
    }
  };
  const sharePdf = async () => {
    if (!pdf || !canSharePdf || sharePending.current || exportRequest.current) return;
    sharePending.current = true; setSharing(true); setPdfError(''); setShareMessage('');
    try {
      // Sharing on this fresh tap preserves the phone's native user activation.
      await navigator.share({ files: [pdf.file], title: t('secondary.detail.shareTitle', { name: selectedRate ? itemName(selectedRate.code, selectedRate.name) : '' }) });
      setShareMessage(t('secondary.detail.reportShared'));
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') setShareMessage(t('secondary.detail.shareCancelled'));
      else setPdfError(t('secondary.detail.shareFailed'));
    } finally { sharePending.current = false; setSharing(false); }
  };

  return (
    <AnimatePresence>
      {selectedRate && (() => {
        const currentRate = (selectedRate.market === 'parallel' ? rates?.parallel[selectedRate.code] : rates?.official[selectedRate.code]) || 0;
        const decimals = selectedRate.market === 'official' ? 4 : (selectedRate.code === 'EGP' || selectedRate.code === 'TRY' ? 3 : 2);
        const market = selectedRate.market === 'parallel' ? t('secondary.common.parallelMarket') : t('secondary.common.centralBank');
        const displayName = itemName(selectedRate.code, selectedRate.name);
        const isMetal = METAL_IDS.includes(selectedRate.code);
        const color = chartStats.change > 0 ? 'var(--positive)' : chartStats.change < 0 ? 'var(--negative)' : 'var(--official)';
        const TrendIcon = chartStats.change > 0 ? ArrowUpRight : chartStats.change < 0 ? ArrowDownRight : Minus;
        const parsedAmount = Number(amount);
        const total = amount !== '' && Number.isFinite(parsedAmount) && parsedAmount >= 0 && currentRate > 0 ? parsedAmount * currentRate : null;
        const changedAt = Date.parse(rates?.lastChanged?.[selectedRate.market]?.[selectedRate.code] || '');
        const updatedAt = Number.isFinite(changedAt) ? changedAt : Date.parse(rates?.lastUpdated || '');
        const firstReading = chartData[0], lastReading = chartData[chartData.length - 1];
        const intraday = chartData.length > 1 && Date.parse(chartData[chartData.length - 1].time) - Date.parse(chartData[0].time) < 172800000;
        const handleCopyRate = async () => {
          triggerHaptic(8);
          try {
            await navigator.clipboard.writeText(t('secondary.detail.copyText', { name: displayName, market, price: currentRate.toFixed(decimals), unit: t('common.lyd') }));
            setCopyError(false); setCopied(true); setTimeout(() => setCopied(false), 2000);
          } catch { setCopied(false); setCopyError(true); }
        };

        return (
          <div className="currency-detail-overlay">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setSelectedRate(null)} className="currency-detail-backdrop" />
            <motion.div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="currency-dialog-title"
              tabIndex={-1} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.18 }} className="currency-detail-dialog" dir={dir}>
              <div className="currency-detail-header">
                <span aria-hidden="true"><FlagIcon flagCode={configTerms.find(term => term.id === selectedRate.code)?.flag || CURRENCIES.find(item => item.code === selectedRate.code)?.flag}
                  name={displayName} className="w-10 h-8" /></span>
                <div>
                  <h2 id="currency-dialog-title">{displayName}</h2>
                  <p>{market}<span dir="ltr">{selectedRate.code}</span></p>
                </div>
                <button aria-label={t('secondary.common.close')} title={t('secondary.common.close')} onClick={() => { triggerHaptic(6); setSelectedRate(null); }}>
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              <div className="currency-detail-content">
                <div className="currency-detail-price">
                  <div><p>{t('secondary.detail.currentPrice')}</p>
                    <div><strong dir="ltr">{currentRate > 0 ? currentRate.toFixed(decimals) : '—'}</strong><span>{t('common.lyd')}</span></div>
                    {Number.isFinite(updatedAt) && <small>{Number.isFinite(changedAt) ? t('secondary.detail.lastPriceChange') : t('secondary.detail.dataUpdate')}: <time dateTime={new Date(updatedAt).toISOString()}>{selectedRate.market === 'official' ? fmtDate(updatedAt) : fmtDateTime(updatedAt)}</time></small>}
                  </div>
                  {chartData.length >= 2 && (
                    <div className="currency-detail-trend">
                      <div style={{ color }}><TrendIcon size={18} aria-hidden="true" /><strong dir="ltr">{chartStats.change > 0 ? '+' : ''}{chartStats.change.toFixed(decimals)} {t('common.lyd')}</strong></div>
                      <span style={{ color }} dir="ltr">{chartStats.changePercent > 0 ? '+' : ''}{chartStats.changePercent.toFixed(selectedRate.market === 'official' ? 4 : 2)}%</span>
                      <small>{selectedRate.market === 'official' ? t('secondary.detail.changeDays') : t('secondary.detail.changeReadings')}</small>
                      <small className="currency-detail-period">
                        <span>{t('secondary.common.from', { time: selectedRate.market === 'official' ? fmtDate(firstReading.time) : fmtDateTime(firstReading.time) })}</span>
                        <span>{t('secondary.common.to', { time: selectedRate.market === 'official' ? fmtDate(lastReading.time) : fmtDateTime(lastReading.time) })}</span>
                      </small>
                      <small>{t('secondary.common.libyaTime')}</small>
                    </div>
                  )}
                </div>

                <div className="currency-detail-grid">
                  <section className="currency-detail-history" aria-label={t('secondary.detail.priceMovement')}>
                    <div className="currency-detail-chart-heading">
                      <h3>{t('secondary.detail.priceMovement')}</h3>
                      <div role="group" aria-label={t('secondary.detail.chartPeriod')}>
                        {(selectedRate.market === 'official' ? ['7d', 'all'] as const : ['24h', '7d', 'all'] as const).map(range => (
                          <button key={range} aria-pressed={chartRange === range} onClick={() => { setChartRange(range); triggerHaptic(5); }}>
                            {range === '24h' ? t('chart.24h') : range === '7d' ? t('chart.7d') : t('secondary.common.all')}
                          </button>
                        ))}
                      </div>
                    </div>
                    {selectedRate.market === 'official' && <p className="currency-detail-daily-note">{t('secondary.detail.officialDailyNote', { count: formatNumber(chartData.length) })}</p>}
                    <div className="currency-detail-chart market-chart" role="group" aria-label={t('secondary.detail.priceChart')}>
                      {chartData.length >= 2 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={chartData} accessibilityLayer margin={{ top: 16, right: 8, left: 8, bottom: 8 }}>
                            <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.18} /><stop offset="100%" stopColor={color} stopOpacity={0.01} /></linearGradient></defs>
                            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 6" />
                            <XAxis dataKey={point => Date.parse(point.time)} type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fontSize: 12, fill: 'var(--muted-ink)' }}
                              ticks={selectedRate.market === 'official' ? chartData.map(point => Date.parse(point.time)) : undefined}
                              tickFormatter={time => selectedRate.market === 'official' ? fmtDayMonth(time) : (chartRange === '24h' || intraday ? fmtTime(time) : fmtDayMonth(time))}
                              minTickGap={36} tickMargin={10} padding={{ left: 10, right: 10 }} axisLine={false} tickLine={false} />
                            <YAxis domain={['auto', 'auto']} orientation={dir === 'rtl' ? 'right' : 'left'} tickCount={selectedRate.market === 'official' ? 2 : 5} tick={{ fontSize: 12, fill: 'var(--muted-ink)' }}
                              tickMargin={8} axisLine={false} tickLine={false} tickFormatter={value => Number(value).toFixed(decimals)} width={72} />
                            <Tooltip content={({ active, payload }) => <PriceChartTooltip active={active} payload={payload} caption={selectedRate.market === 'official' ? t('secondary.detail.officialDayPrice') : displayName} unit={isMetal ? t('secondary.common.lydPerGram') : t('common.lyd')} color={color} decimals={decimals} daily={selectedRate.market === 'official'} />} />
                            <Area type={selectedRate.market === 'official' ? 'stepAfter' : 'monotoneX'} dataKey="value" stroke={color} strokeWidth={2.8}
                              strokeLinecap="round" strokeLinejoin="round" connectNulls={false} fill={`url(#${fillId})`}
                              activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 3 }} isAnimationActive={false} />
                          </AreaChart>
                        </ResponsiveContainer>
                      ) : <div className="currency-detail-empty" role="status"><ChartNoAxesCombined size={28} aria-hidden="true" /><p>{t('chart.noHistory')}</p></div>}
                    </div>
                    {chartData.length > 0 && (
                      <details open={showHistoryTable} onToggle={event => setShowHistoryTable(event.currentTarget.open)} className="currency-detail-records">
                        <summary>{t('secondary.common.historicalReadings')}</summary>
                        {showHistoryTable && <div>
                          <table>
                            <caption className="sr-only">{t('secondary.detail.historyCaption', { name: displayName })}</caption>
                            <thead><tr><th scope="col">{selectedRate.market === 'official' ? t('secondary.common.day') : t('secondary.common.dateTime')}</th><th scope="col">{t('secondary.detail.priceLyd')}</th></tr></thead>
                            <tbody>{chartData.map((point, index) => (
                              <tr key={`${point.time}-${index}`}><td><time dateTime={point.time}>{selectedRate.market === 'official' ? fmtDate(point.time) : fmtDateTime(point.time)}</time></td><td><span dir="ltr">{point.value.toFixed(decimals)}</span></td></tr>
                            ))}</tbody>
                          </table>
                        </div>}
                      </details>
                    )}
                  </section>

                  <div className="currency-detail-information">
                    <section aria-label={t('secondary.common.periodSummary')}>
                      <h3>{t('secondary.common.periodSummary')}</h3>
                      <dl className="currency-detail-statistics">
                        {[
                          { label: t('secondary.common.highestPrice'), value: chartStats.max },
                          { label: t('secondary.common.lowestPrice'), value: chartStats.min },
                          { label: t('secondary.common.avgReadings'), value: chartStats.avg },
                          { label: t('secondary.detail.rangeSpread'), value: Math.max(0, chartStats.max - chartStats.min) },
                        ].map(stat => <div key={stat.label}><dt>{stat.label}</dt><dd><strong dir="ltr">{chartData.length ? stat.value.toFixed(decimals) : '—'}</strong><span>{t('common.lyd')}</span></dd></div>)}
                      </dl>
                    </section>

                    <section className="currency-detail-converter" aria-labelledby="detail-converter-title">
                      <h3 id="detail-converter-title"><Calculator size={18} aria-hidden="true" />{t('secondary.detail.quickConvert')}</h3>
                      <label htmlFor="detail-amount">{isMetal ? t('secondary.detail.quantity') : t('secondary.common.foreignAmount')}</label>
                      <input id="detail-amount" type="number" inputMode="decimal" min="0" step="any" dir="ltr" value={amount}
                        onChange={event => setAmount(event.target.value)} placeholder="0" />
                      <div className="currency-detail-presets" role="group" aria-label={t('secondary.detail.quickAmounts')}>
                        {[50, 100, 500, 1000, 5000].map(value => <button key={value} aria-pressed={amount === String(value)}
                          onClick={() => { triggerHaptic(4); setAmount(String(value)); }}>{formatNumber(value)}</button>)}
                      </div>
                      <div className="currency-detail-total"><span>{t('secondary.common.valueInLyd')}</span>
                        <output htmlFor="detail-amount"><strong dir="ltr">{total !== null && Number.isFinite(total) ? formatNumber(total, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</strong><span>{t('common.lyd')}</span></output>
                      </div>
                    </section>

                    <details className="currency-detail-long-range">
                      <summary>{t('secondary.detail.last30Readings')}</summary>
                      <dl>{[
                        { label: t('secondary.detail.highestReading'), value: advancedStats.resistance },
                        { label: t('secondary.detail.lowestReading'), value: advancedStats.support },
                        { label: t('secondary.common.avgReadings'), value: advancedStats.ma30 },
                      ].map(stat => <div key={stat.label}><dt>{stat.label}</dt><dd dir="ltr">{stat.value > 0 ? stat.value.toFixed(decimals) : '—'} {t('common.lyd')}</dd></div>)}</dl>
                    </details>
                  </div>
                </div>
              </div>

              {(pdfProgress || pdf || pdfError) && <div className="currency-report-panel" aria-busy={!!pdfProgress || sharing}>
                {pdfProgress && <p role="status"><LoaderCircle size={16} className="animate-spin" aria-hidden="true" />{pdfProgress}</p>}
                {pdf && !pdfProgress && <><div className="currency-report-ready"><span role="status"><CheckCircle2 size={16} aria-hidden="true" />{t('secondary.detail.reportReady')}</span><a href={pdf.url} target="_blank" rel="noopener noreferrer" aria-label={t('secondary.detail.openPdf')} title={t('secondary.detail.openPdf')}><ExternalLink size={17} aria-hidden="true" /></a></div>
                  <p className="currency-report-stamp">{t('secondary.detail.savedSnapshot', { time: fmtDateTime(pdf.generatedAt) })}</p>
                  <div className="currency-report-buttons"><a href={pdf.url} download={pdf.file.name}><Download size={17} aria-hidden="true" />{t('secondary.detail.downloadPdf')}</a>
                    {canSharePdf && <button onClick={sharePdf} disabled={sharing || !!pdfProgress}><Share2 size={17} aria-hidden="true" />{sharing ? t('secondary.detail.sharing') : t('secondary.detail.sharePdf')}</button>}</div>
                  {!canSharePdf && <p className="currency-report-stamp">{t('secondary.detail.shareAfterDownload')}</p>}
                </>}
                {shareMessage && <p role="status">{shareMessage}</p>}
                {pdfError && <p role="alert">{pdfError}</p>}
              </div>}
              <div className="currency-detail-footer">
                <button onClick={handleCopyRate} disabled={currentRate <= 0} aria-label={t('secondary.detail.copyPrice')} title={copyError ? t('secondary.common.copyFailedRetry') : copied ? t('secondary.common.copied') : t('secondary.detail.copyPrice')}>
                  {copyError ? <X size={18} aria-hidden="true" /> : copied ? <CheckCircle2 size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
                  <span role="status">{copyError ? t('secondary.common.copyFailed') : copied ? t('secondary.common.copiedBang') : t('secondary.common.copy')}</span>
                </button>
                <button disabled={!Number.isFinite(currentRate) || currentRate <= 0 || !!pdfProgress || sharing} aria-label={t('secondary.detail.preparePdf')} title={t('secondary.detail.preparePdf')}
                  onClick={preparePdf}>
                  {pdfProgress ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <FileDown size={18} aria-hidden="true" />}<span>{pdfProgress ? t('secondary.detail.preparing') : pdf ? t('secondary.detail.updateReport') : t('secondary.detail.pdfReport')}</span>
                </button>
                <button className="currency-detail-close" onClick={() => { triggerHaptic(6); setSelectedRate(null); }}>{t('secondary.common.close')}</button>
              </div>
            </motion.div>
          </div>
        );
      })()}
    </AnimatePresence>
  );
};
