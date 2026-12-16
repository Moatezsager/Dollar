import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Clock3, Scale, WifiOff } from 'lucide-react';
import { HistoryPoint, Rates } from '../../types/rates';
import { buildSpreadModel, spreadNumber, spreadReading } from '../../utils/cashChecksSpread';
import { useI18n } from '../../i18n';

interface Props { history: HistoryPoint[]; rates: Rates | null; isOffline: boolean; onOpenDetails: () => void }

export function CashChecksSpreadSummary({ history, rates, isOffline, onOpenDetails }: Props) {
  const { t, formatDateTime } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const updateClock = () => { if (document.visibilityState !== 'hidden') setNow(Date.now()); };
    const timer = setInterval(updateClock, 60000);
    document.addEventListener('visibilitychange', updateClock);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', updateClock); };
  }, []);
  const model = useMemo(() => buildSpreadModel(history, rates, 1, Math.max(now, Date.now())), [history, rates, now]);
  const { latest, pending, stale } = model;
  const status = isOffline ? t('secondary.spread.statusOfflineSaved') : pending ? t('secondary.spread.statusPending') : stale ? t('secondary.spread.statusStaleLong') : t('secondary.spread.statusShared');
  const StatusIcon = isOffline ? WifiOff : Clock3;

  return <section className="spread-teaser" aria-label={t('secondary.spread.summaryLabel')}>
    <div className="spread-teaser-copy">
      <h2><Scale size={20} aria-hidden="true" />{t('secondary.spread.title')}</h2>
      <p>{latest ? spreadReading(model, t).headline : t('secondary.spread.waitingPair')}</p>
      <div className={`spread-teaser-status ${isOffline || pending || stale ? 'is-caution' : ''}`}>
        {latest ? <><StatusIcon size={14} aria-hidden="true" /><span>{status}</span>
          <time dateTime={new Date(latest.time).toISOString()}>{formatDateTime(latest.time, { dateStyle: undefined, timeStyle: undefined, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time></>
          : <span>{t('secondary.spread.notFromDifferentTimes')}</span>}
      </div>
    </div>
    <dl className="spread-teaser-values">
      <div><dt>{t('secondary.spread.gapPerDollar')}</dt><dd><strong dir="ltr">{latest ? spreadNumber(latest.gap, true) : '—'}</strong><span>{t('common.lyd')}</span></dd></div>
      <div><dt>{t('secondary.spread.premiumOfCash')}</dt><dd><b dir="ltr">{latest ? `${spreadNumber(latest.premium, true)}%` : '—'}</b></dd></div>
    </dl>
    <button type="button" onClick={onOpenDetails} aria-label={t('secondary.spread.viewMoreLabel')}>{t('secondary.spread.viewMore')}<ArrowLeft size={17} aria-hidden="true" className="ltr:rotate-180" /></button>
  </section>;
}
