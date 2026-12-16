import React, { forwardRef } from 'react';
import { Rates, CurrencyItem, METAL_IDS } from '../types/rates';
import { PdfFlagIcon } from './modals/PdfExportModal';
import { useI18n } from '../i18n';

interface PrintableBulletinProps {
  rates: Rates | null;
  configTerms: any[];
  staleCurrencies: Set<string>;
  officialCurrencyList: CurrencyItem[];
  selectedCurrencies: string[];
  selectedOfficialCurrencies: string[];
  usdRate: number;
  prevUsdRate: number;
  usdChecksRate: number;
  prevUsdChecksRate: number;
}

const isPrice = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

export const PrintableBulletin = forwardRef<HTMLDivElement, PrintableBulletinProps>(({
  rates, configTerms, staleCurrencies, officialCurrencyList, selectedCurrencies, selectedOfficialCurrencies,
}, ref) => {
  const { dir, t, itemName, formatNumber, formatDateTime } = useI18n();
  const parallel = configTerms.filter(c => c.id !== 'OFFICIAL_USD' && selectedCurrencies.includes(c.id) &&
    !staleCurrencies.has(c.id) && isPrice(rates?.parallel[c.id]));
  const official = officialCurrencyList.filter(c => selectedOfficialCurrencies.includes(c.code) && isPrice(rates?.official[c.code]));
  const groups = [
    { id: 'parallel', title: t('legal.bulletin.parallelTitle'), unit: t('legal.bulletin.parallelUnit'), official: false,
      items: parallel.filter(c => !METAL_IDS.includes(c.id)).map(c => ({ code: c.id, name: itemName(c.id, c.name), flag: c.flag })) },
    { id: 'metals', title: t('legal.bulletin.metalsTitle'), unit: t('legal.bulletin.metalsUnit'), official: false,
      items: parallel.filter(c => METAL_IDS.includes(c.id)).map(c => ({ code: c.id, name: itemName(c.id, c.name), flag: c.flag })) },
    { id: 'official', title: t('legal.bulletin.officialTitle'), unit: t('legal.bulletin.officialUnit'), official: true,
      items: official.map(c => ({ ...c, name: itemName(c.code, c.name) })) },
  ];
  const updated = rates?.lastUpdated ? new Date(rates.lastUpdated) : null;
  const updatedLabel = updated && Number.isFinite(updated.getTime())
    ? formatDateTime(updated, { dateStyle: undefined, timeStyle: undefined, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : t('legal.bulletin.updatedUnavailable');

  return (
    <div id="pdf-report-container" ref={ref} className="pdf-bulletin" dir={dir}>
      <style>{`
        #pdf-report-container.pdf-bulletin { position: absolute; top: -9999px; left: -9999px; width: 210mm; padding: 12mm; opacity: 0; pointer-events: none; background: #fff; color: #17262e; font-family: 'Cairo', Arial, sans-serif; font-size: 11px; line-height: 1.7; letter-spacing: 0; box-sizing: border-box; }
        .pdf-bulletin-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; border-bottom: 2px solid #047857; padding-bottom: 16px; margin-bottom: 16px; }
        .pdf-bulletin-brand { display: flex; align-items: center; gap: 12px; }
        .pdf-bulletin-brand img { width: 48px; height: 48px; object-fit: contain; border-radius: 4px; }
        .pdf-bulletin h1 { font-size: 22px; font-weight: 800; margin: 0; }
        .pdf-bulletin-header p { color: #52656f; margin: 4px 0 0; font-size: 11px; }
        .pdf-bulletin-meta { color: #52656f; font-size: 10px; line-height: 1.9; }
        .pdf-bulletin-meta strong { color: #17262e; font-weight: 600; }
        .pdf-bulletin-summary { display: flex; justify-content: space-between; align-items: center; gap: 16px; background: #eef6f2; color: #17262e; padding: 10px 12px; margin-bottom: 20px; border-inline-start: 3px solid #047857; }
        .pdf-bulletin-summary strong { font-size: 13px; }
        .pdf-bulletin-section { margin-bottom: 22px; break-inside: auto; }
        .pdf-bulletin-section h2 { font-size: 14px; font-weight: 700; margin-bottom: 4px; }
        .pdf-bulletin-section > p { color: #52656f; font-size: 10px; margin-bottom: 8px; }
        .pdf-bulletin table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        .pdf-bulletin th { background: #e9eef0; font-size: 10px; font-weight: 700; }
        .pdf-bulletin th, .pdf-bulletin td { padding: 8px 6px; border-bottom: 1px solid #cad4d9; text-align: center; vertical-align: middle; overflow-wrap: anywhere; }
        .pdf-bulletin th:first-child, .pdf-bulletin td:first-child { width: 30%; text-align: start; }
        .pdf-bulletin td:first-child > div { display: flex; align-items: center; gap: 8px; }
        .pdf-bulletin td:first-child strong { font-size: 11px; font-weight: 600; }
        .pdf-bulletin td:first-child small { display: block; color: #52656f; font-size: 9px; }
        .pdf-bulletin tbody tr:nth-child(even) { background: #f4f6f7; }
        .pdf-bulletin .pdf-number { font-family: 'Cairo', Arial, sans-serif; font-variant-numeric: tabular-nums; direction: ltr; }
        .pdf-bulletin .pdf-current { font-weight: 800; font-size: 12px; }
        .pdf-bulletin .pdf-up { color: #be123c; }
        .pdf-bulletin .pdf-down { color: #047857; }
        .pdf-bulletin-notes { border-top: 1px solid #cad4d9; padding-top: 12px; color: #52656f; font-size: 10px; }
        .pdf-bulletin-notes p { margin-bottom: 6px; }
        .pdf-bulletin-footer { display: flex; justify-content: space-between; gap: 16px; border-top: 1px solid #cad4d9; margin-top: 16px; padding-top: 8px; font-size: 9px; color: #52656f; }
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          html, body, body #root .app-shell { background: #fff !important; color-scheme: light !important; }
          body #root, body #root .app-shell { height: auto !important; min-height: 0 !important; overflow: visible !important; }
          .app-shell > :not(#pdf-report-container) { display: none !important; }
          #pdf-report-container.pdf-bulletin { display: block !important; position: static !important; width: auto !important; min-height: 0 !important; padding: 0 2mm !important; margin: 0 !important; opacity: 1 !important; pointer-events: auto; }
          .pdf-bulletin thead { display: table-header-group; }
          .pdf-bulletin tr, .pdf-bulletin-header, .pdf-bulletin-summary, .pdf-bulletin-notes, .pdf-bulletin-footer { break-inside: avoid; }
          .pdf-bulletin-section h2, .pdf-bulletin-section > p { break-after: avoid; }
        }
      `}</style>
      <header className="pdf-bulletin-header">
        <div className="pdf-bulletin-brand"><img src="/logo.png" alt="" /><div><h1>{t('legal.bulletin.brand')}</h1><p>{t('legal.bulletin.subtitle')}</p></div></div>
        <div className="pdf-bulletin-meta">
          <div>{t('legal.bulletin.preparedAt')} <strong>{formatDateTime(new Date(), { dateStyle: undefined, timeStyle: undefined, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong></div>
          <div>{t('legal.bulletin.dataUpdated')} <strong>{updatedLabel}</strong></div>
          <div>{t('legal.bulletin.metaNote')}</div>
        </div>
      </header>
      <div className="pdf-bulletin-summary"><strong>{t('legal.bulletin.summaryTitle')}</strong><span>{t('legal.bulletin.summaryNote', { count: formatNumber(parallel.length + official.length) })}</span></div>
      {groups.filter(group => group.items.length > 0).map(group => (
        <section className="pdf-bulletin-section" key={group.id} data-market={group.id}>
          <h2>{group.title}</h2><p>{t('legal.bulletin.groupNote', { unit: group.unit, count: formatNumber(group.items.length) })}</p>
          <table>
            <thead><tr><th scope="col">{t('legal.bulletin.colItem')}</th><th scope="col">{t('legal.bulletin.colCurrent')}</th><th scope="col">{t('legal.bulletin.colPrevious')}</th><th scope="col">{t('legal.bulletin.colChange')}</th><th scope="col">{t('legal.bulletin.colChangePct')}</th><th scope="col">{t('legal.bulletin.colMovement')}</th></tr></thead>
            <tbody>{group.items.map(item => {
              const price = (group.official ? rates?.official[item.code] : rates?.parallel[item.code]) as number;
              const previous = group.official ? rates?.previousOfficial?.[item.code] : rates?.previousParallel?.[item.code];
              const hasPrevious = isPrice(previous);
              const difference = hasPrevious ? price - previous : null;
              const decimals = group.official ? 4 : 2;
              const changed = difference !== null && Math.abs(difference) >= .5 * Math.pow(10, -decimals);
              const tone = changed ? difference! > 0 ? 'pdf-up' : 'pdf-down' : '';
              const unit = group.id === 'metals' ? item.code.includes('LIRA') || item.code.includes('MUJARA') ? t('legal.bulletin.unitPiece') : t('legal.bulletin.unitGram') : item.code;
              return (
                <tr key={item.code} data-code={item.code}>
                  <td><div><PdfFlagIcon flagCode={item.flag} size={16} /><span><strong>{item.name}</strong><small>{unit}</small></span></div></td>
                  <td className="pdf-number pdf-current">{formatNumber(price, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</td>
                  <td className="pdf-number">{hasPrevious ? formatNumber(previous, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '—'}</td>
                  <td className={`pdf-number ${tone}`}>{difference === null ? '—' : formatNumber(changed ? difference : 0, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, signDisplay: 'exceptZero' })}</td>
                  <td className={`pdf-number ${tone}`}>{difference === null ? '—' : `${formatNumber(changed ? difference / previous! * 100 : 0, { minimumFractionDigits: group.official ? 4 : 2, maximumFractionDigits: group.official ? 4 : 2, signDisplay: 'exceptZero' })}%`}</td>
                  <td className={tone}>{difference === null ? t('legal.bulletin.unavailable') : changed ? difference > 0 ? t('legal.bulletin.rising') : t('legal.bulletin.falling') : t('legal.bulletin.stable')}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </section>
      ))}
      {parallel.length + official.length === 0 && <p>{t('legal.bulletin.empty')}</p>}
      <div className="pdf-bulletin-notes">
        <p><strong>{t('legal.bulletin.sourcesLabel')}</strong> {t('legal.bulletin.sourcesText')}</p>
        <p>{t('legal.bulletin.notesP2')}</p>
        <p>{t('legal.bulletin.notesP3')}</p>
      </div>
      <footer className="pdf-bulletin-footer"><span>{t('legal.bulletin.footerBrand')}</span><span>{typeof window !== 'undefined' ? window.location.host : ''}</span><span>{t('legal.bulletin.footerNote')}</span></footer>
    </div>
  );
});

PrintableBulletin.displayName = 'PrintableBulletin';
