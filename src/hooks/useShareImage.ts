import { useState } from "react";
import { HistoryPoint } from "../types/rates";
import { useI18n } from "../i18n";
import { trackEvent } from "../utils/trackEvent";

export interface ShareCardData {
  code: string; name: string; price: number; isGold: boolean;
  max: number | null; min: number | null; avg: number | null;
  trend: 'up' | 'down' | 'flat' | null;
}

// 24h stats only from real readings; fewer than two means unknown, not
// max=min=avg=current price dressed up as a day range.
export function shareCardStats(history: HistoryPoint[], code: string, price: number, isGold: boolean, now = Date.now()): ShareCardData {
  const cutoff = now - 24 * 60 * 60 * 1000;
  const values = history
    .filter(h => Date.parse(h.time) >= cutoff)
    .map(h => code === 'USD_CASH' ? h.usdParallel || h.ratesParallel?.USD || 0
      : code === 'USD_CHECKS' ? h.ratesParallel?.USD_CHECKS || h.ratesParallel?.USD_JBANK || h.ratesParallel?.USD_NCB || 0
      : h.ratesParallel?.[code] || 0)
    .filter(v => Number.isFinite(v) && v > 0);
  if (values.length < 2) return { code, name: '', price, isGold, max: null, min: null, avg: null, trend: null };
  return {
    code, name: '', price, isGold,
    max: Math.max(...values), min: Math.min(...values),
    avg: values.reduce((a, b) => a + b, 0) / values.length,
    trend: price > values[0] ? 'up' : price < values[0] ? 'down' : 'flat',
  };
}

export function useShareImage(
  history: HistoryPoint[],
  triggerHaptic: (pattern?: number | number[]) => void,
  addToast: (title: string, message: string, type?: 'info' | 'up' | 'down') => void
) {
  const { t } = useI18n();
  const [isGeneratingShareImage, setIsGeneratingShareImage] = useState(false);
  const [shareData, setShareData] = useState<ShareCardData | null>(null);

  const handleShareCardImage = async (code: string, name: string, price: number, isGold = false) => {
    if (isGeneratingShareImage) return;
    trackEvent('share');
    setIsGeneratingShareImage(true);
    triggerHaptic(10);
    try {
      setShareData({ ...shareCardStats(history, code, price, isGold), name });

      // Ensure fonts & React DOM state are ready before capturing
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready.catch(() => {});
      }
      await new Promise(resolve => setTimeout(resolve, 120));

      const node = document.getElementById('share-card-node');
      if (!node) throw new Error('share card node missing');
      if (node) {
        const fileName = `dinar-index-${code}.png`;
        const { toPng } = await import("html-to-image");
        const dataUrl = await toPng(node, { cacheBust: true, pixelRatio: 3, quality: 1 });
        
        // Try web share first
        if (navigator.share) {
          const response = await fetch(dataUrl);
          const blob = await response.blob();
          const file = new File([blob], fileName, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: t('brand.name'),
              text: t('share.now', { name, price: price.toFixed(isGold ? 0 : 2) }),
              files: [file]
            });
            return;
          }
        }
        
        // Fallback to download
        const link = document.createElement('a');
        link.download = fileName;
        link.href = dataUrl;
        link.click();
        addToast(t('share.saved'), t('share.savedText'), 'info');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return; // visitor cancelled the share sheet
      console.error(err);
      addToast(t('share.error'), t('share.errorText'), 'down');
    } finally {
      setIsGeneratingShareImage(false);
      setShareData(null);
    }
  };

  return {
    isGeneratingShareImage,
    shareData,
    handleShareCardImage,
  };
}
