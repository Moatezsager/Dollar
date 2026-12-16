// Pure converter math: a missing rate must stay missing. Substituting 1
// (the old `rate || 1`) presented a fabricated 1:1 official price for
// checks/transfers, which have no official rate at all.
export function parseAmount(text: string): number {
  const ascii = text
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, ch => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
  const match = ascii.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/);
  return match ? parseFloat(match[0].replace(/,/g, '')) : 0;
}

export interface ConverterAmounts {
  topAmount: number | null;
  parallelAmount: number | null;
  officialAmount: number | null;
}

export function convertAmounts(
  activeField: 'top' | 'parallel' | 'official',
  inputValue: string,
  parallelRate: number,
  officialRate: number,
  inputIsLyd: boolean,
): ConverterAmounts {
  const parsed = parseAmount(inputValue);
  const parallel = parallelRate > 0 && Number.isFinite(parallelRate) ? parallelRate : null;
  const official = officialRate > 0 && Number.isFinite(officialRate) ? officialRate : null;
  let top: number | null = null;
  if (activeField === 'top' && !inputIsLyd) top = parsed;
  else if (activeField === 'official') top = official ? parsed / official : null;
  else top = parallel ? parsed / parallel : null; // 'parallel', or LYD typed in the top field
  return {
    topAmount: top,
    parallelAmount: activeField === 'parallel' || (activeField === 'top' && inputIsLyd)
      ? parsed
      : top !== null && parallel ? top * parallel : null,
    officialAmount: activeField === 'official'
      ? parsed
      : top !== null && official ? top * official : null,
  };
}
