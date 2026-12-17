/**
 * Plausibility guard for manual price saves (typo protection).
 *
 * A manual edit that moves a price implausibly far from the current saved
 * price (e.g. 117 instead of 11.7, or 850 instead of 8500 for gold) is not
 * saved silently: the route answers 409 with an Arabic explanation and the
 * caller must re-send with `confirmLargeChange: true` if the jump is real.
 * Thresholds mirror the existing WhatsApp spike guard (25%, TND/EGP 100%)
 * so legitimate market moves are not blocked. First-ever entries (no
 * current price) are only checked against the configured term bounds.
 * This never changes prices; it only asks for confirmation.
 */
export interface SuspiciousManualRate {
  code: string;
  name: string;
  oldVal: number | null;
  newVal: number;
  changePct: number | null;
  reason: 'large-change' | 'out-of-bounds';
}

interface GuardTerm { id: string; name?: string; min?: number; max?: number }

export function allowedManualDeviation(code: string): number {
  return code === 'TND' || code === 'EGP' ? 1.0 : 0.25;
}

export function findSuspiciousManualRates(
  entries: Array<{ code: string; value: number; name?: string }>,
  current: Record<string, number | undefined>,
  terms: GuardTerm[] = [],
): SuspiciousManualRate[] {
  const suspicious: SuspiciousManualRate[] = [];
  for (const { code, value, name } of entries) {
    if (!Number.isFinite(value) || value <= 0) continue;
    const term = terms.find(t => t.id === code);
    const displayName = name || term?.name || code;
    const oldVal = current?.[code];
    if (typeof oldVal === 'number' && Number.isFinite(oldVal) && oldVal > 0) {
      if (oldVal === value) continue;
      const deviation = Math.abs(value - oldVal) / oldVal;
      if (deviation > allowedManualDeviation(code)) {
        suspicious.push({
          code, name: displayName, oldVal, newVal: value,
          changePct: Math.round(((value - oldVal) / oldVal) * 1000) / 10,
          reason: 'large-change',
        });
      }
      continue;
    }
    // No current price to compare with: only the configured bounds apply,
    // so a first entry is never blocked by a relative check.
    if (term && Number.isFinite(term.min) && Number.isFinite(term.max)
      && (term.min as number) > 0 && (term.max as number) > (term.min as number)
      && (value < (term.min as number) || value > (term.max as number))) {
      suspicious.push({ code, name: displayName, oldVal: null, newVal: value, changePct: null, reason: 'out-of-bounds' });
    }
  }
  return suspicious;
}

export function suspiciousManualRatesMessage(suspicious: SuspiciousManualRate[]): string {
  const lines = suspicious.map(item => item.reason === 'large-change'
    ? `${item.name}: من ${item.oldVal} إلى ${item.newVal} (تغيّر ${item.changePct !== null && item.changePct > 0 ? '+' : ''}${item.changePct}٪)`
    : `${item.name}: ${item.newVal} خارج النطاق المعقول المضبوط لهذا الصنف`);
  return `لم يُحفظ شيء: تغيّر كبير غير معتاد قد يكون خطأ مطبعياً — ${lines.join('؛ ')}. `
    + 'راجع الرقم، وإن كان صحيحاً فعلاً أعد الإرسال مع تأكيد التغيّر الكبير (confirmLargeChange).';
}
