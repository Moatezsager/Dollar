import React from 'react';
import { ArrowDownRight, ArrowUpRight, Clock, Share2 } from 'lucide-react';
import { FlagIcon } from './FlagIcon';
import { usePriceFlash } from '../hooks/usePriceFlash';
import { useI18n } from '../i18n';

interface RateCellProps {
  key?: string | number | null;
  term: { id: string; name: string; flag: string };
  rate: number;
  prevRate: number;
  trend?: number;
  lastChangedDate?: string;
  fallbackType?: "coins" | "building" | "send";
  decimals?: number;
  variant?: "card" | "horizontal";
  onClick: () => void;
  onShare?: (e: React.MouseEvent) => void;
}


const getSubLabel = (id: string, t: (k: string) => string) => {
  const exact = ['GOLD_SCRAP_18','GOLD_SCRAP_21','GOLD_SCRAP_24','GOLD_OUNCE_24','SILVER_BAR','USD','EUR','GBP','TRY','EGP','TND','AED','SAR','CHF','CAD','JOD'];
  if (exact.includes(id)) return t(`sub.${id}`);
  if (id.includes('GOLD_INGOT')) return t('sub.GOLD_INGOT');
  if (id.includes('GOLD_LIRA')) return t('sub.GOLD_LIRA');
  if (id.includes('SILVER')) return t('sub.SILVER');
  return id.replace(/_/g, ' ');
};

export const RateCell = ({ 
  term, 
  rate, 
  prevRate, 
  trend, 
  lastChangedDate, 
  fallbackType = "coins", 
  decimals = 2,
  onClick,
  onShare
}: RateCellProps) => {
  const { t, itemName, relativeTime, formatDateTime } = useI18n();
  const flash = usePriceFlash(decimals === 4 ? Number(rate.toFixed(4)) : rate);
  const rawDiff = prevRate > 0 ? (decimals === 4 ? (Math.round(rate * 10000) - Math.round(prevRate * 10000)) / 10000 : rate - prevRate) : 0;
  const threshold = decimals === 4 ? 0.00005 : 0.005;
  const isUp = rawDiff >= threshold;
  const isDown = rawDiff <= -threshold;
  const changePercent = prevRate > 0 && Math.abs(rawDiff) >= threshold
    ? ((rawDiff / prevRate) * 100) 
    : (trend ?? 0);
  const isTrendUp = changePercent >= 0.01 || isUp;
  const isTrendDown = changePercent <= -0.01 || isDown;
  const isChange = isTrendUp || isTrendDown;

  const priceColor = flash === 'up'
    ? 'text-emerald-400 font-bold'
    : flash === 'down'
    ? 'text-rose-400 font-bold'
    : isTrendUp
    ? 'text-emerald-400'
    : isTrendDown
    ? 'text-rose-400'
    : 'text-white';

  const subLabel = getSubLabel(term.id, t);
  const displayName = itemName(term.id, term.name);
  const isGoldOrSilver = term.id.includes('GOLD') || term.id.includes('SILVER') || term.id.includes('METAL');

  return (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      aria-label={t('rate.viewDetails', { name: displayName, price: rate > 0 ? `${rate.toFixed(decimals)} ${t('rate.lydFull')}` : t('rate.priceUnavailable') })}
      onClick={onClick}
      className={`rate-card bg-[#0c1322] hover:bg-[#101a2e] border border-slate-800/90 hover:border-slate-700/90 rounded-2xl p-4 sm:p-5 min-h-[160px] sm:min-h-[190px] flex flex-col justify-between cursor-pointer transition-all duration-200 shadow-sm hover:shadow-lg active:scale-[0.98] select-none relative group overflow-hidden ${
        flash === 'up' 
          ? 'shadow-[0_0_20px_rgba(16,185,129,0.25)] border-emerald-500/40 bg-emerald-500/10' 
          : flash === 'down' 
          ? 'shadow-[0_0_20px_rgba(244,63,94,0.25)] border-rose-500/40 bg-rose-500/10' 
          : ''
      }`}
    >
      <div className="rate-heading flex items-start">
        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
          <div className="w-9 h-9 sm:w-11 sm:h-11 shrink-0 flex items-center justify-center transition-transform group-hover:scale-105 duration-200">
            <FlagIcon flagCode={term.flag || term.id} name={term.name} fallbackType={fallbackType} className="w-full h-full" />
          </div>
          <div className="flex flex-col min-w-0 flex-1 justify-center">
            <span className="text-sm sm:text-base font-black text-white tracking-tight leading-snug break-normal">
              {displayName}
            </span>
            <span className="text-xs text-slate-400 font-semibold leading-tight mt-0.5 truncate">
              {subLabel}
            </span>
          </div>
        </div>

      </div>

      <div className="rate-value my-auto py-3 flex flex-col gap-2">
        <div className="flex items-baseline gap-1.5 sm:gap-2">
          <span className={`text-2xl sm:text-3xl font-black font-mono tabular-nums ${priceColor}`}>
            {rate > 0 ? rate.toFixed(decimals) : '—'}
          </span>
          <span className="text-xs font-semibold text-slate-400">{t('common.lyd')}</span>
        </div>
        <div className="shrink-0 pt-0.5">
          {isChange ? (
            <span className={`inline-flex items-center gap-1 text-xs font-mono font-bold px-2 sm:px-2.5 py-1 rounded-lg border shadow-sm ${
              isTrendUp 
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25' 
                : 'bg-rose-500/10 text-rose-400 border-rose-500/25'
            }`}>
              {isTrendUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
              <span dir="ltr">{isTrendUp ? '+' : ''}{changePercent.toFixed(decimals === 4 ? 4 : 2)}%</span>
            </span>
          ) : (
            <span className="inline-flex items-center text-xs font-mono font-semibold text-slate-200 bg-slate-800/90 px-2.5 py-1 rounded-lg border border-white/10 shadow-sm">
              {t('common.stable')}
            </span>
          )}
        </div>
      </div>

      <div className="rate-footer pt-2.5 border-t border-white/[0.07] flex flex-col gap-1 text-xs text-slate-400">
        <div className="flex items-center justify-between gap-1">
          <span className="text-slate-400 font-sans">{t('common.previous')}</span>
          <span dir="ltr" className="text-slate-200 font-bold">{prevRate > 0 ? prevRate.toFixed(decimals) : '—'}</span>
        </div>
        {lastChangedDate && Number.isFinite(Date.parse(lastChangedDate)) && (
          <div className="flex items-center gap-1.5 text-slate-400 font-sans truncate text-[11px] sm:text-xs">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{decimals === 4 ? formatDateTime(lastChangedDate) : relativeTime(lastChangedDate)}</span>
          </div>
        )}
      </div>
      {onShare && rate > 0 && (
        <button type="button" aria-label={t('rate.shareImage', { name: displayName })} title={t('rate.shareImageTitle')}
          onClick={onShare}
          className="absolute top-2 end-2 w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 flex items-center justify-center">
          <Share2 className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
