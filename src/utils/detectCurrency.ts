// Single source for converter currency detection (was duplicated verbatim
// in CurrencyConverterSection and useRatesCalculations).
export function detectCurrency(text: string): string | null {
  const lower = text.toLowerCase();
  if (lower.includes('$') || lower.includes('usd') || lower.includes('دولار')) return 'USD';
  if (lower.includes('€') || lower.includes('eur') || lower.includes('يورو')) return 'EUR';
  if (lower.includes('£') || lower.includes('gbp') || lower.includes('باوند') || lower.includes('استرليني')) return 'GBP';
  if (lower.includes('tnd') || lower.includes('تونسي')) return 'TND';
  if (lower.includes('egp') || lower.includes('جنيه') || lower.includes('مصر')) return 'EGP';
  if (lower.includes('try') || lower.includes('₺') || lower.includes('ليرة') || lower.includes('تركي')) return 'TRY';
  if (lower.includes('cad') || lower.includes('كندي')) return 'CAD';
  if (lower.includes('aed') || lower.includes('درهم') || lower.includes('اماراتي')) return 'AED';
  if (lower.includes('sar') || lower.includes('ريال') || lower.includes('سعودي')) return 'SAR';
  if (lower.includes('lyd') || lower.includes('د.ل') || lower.includes('دينار') || lower.includes('ليبي')) return 'LYD';
  return null;
}
