// Safe Intl formatting for visitor browsers.
//
// Production crash (2026-12-17): callers cleared the default
// dateStyle/timeStyle by passing them as `undefined` alongside component
// fields (day/month/hour...). V8/Node silently drops undefined options, so
// tests passed, but other engines (WebKit/Safari) keep the style and throw
// `TypeError: Invalid option : option` when a style is combined with
// component fields, crashing the whole page render.
//
// These helpers therefore never hand Intl an option bag containing
// undefined/null values or a style+component mix, and they degrade to a
// plain fallback instead of throwing for any invalid locale/option/date.

const DATE_COMPONENTS = [
  'weekday', 'era', 'year', 'month', 'day', 'dayPeriod',
  'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZoneName',
] as const;

function cleanOptions<T extends object>(options?: T | null): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (!options || typeof options !== 'object') return clean;
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && value !== null) clean[key] = value;
  }
  return clean;
}

/**
 * Merge caller options over the medium/short defaults. An explicitly
 * undefined option means "clear that default" (the old caller idiom), and
 * component fields always win over dateStyle/timeStyle.
 */
export function sanitizeDateTimeOptions(
  options?: Intl.DateTimeFormatOptions | null,
): Intl.DateTimeFormatOptions {
  const merged: Record<string, unknown> = {
    timeZone: 'Africa/Tripoli', dateStyle: 'medium', timeStyle: 'short',
  };
  if (options && typeof options === 'object') {
    for (const [key, value] of Object.entries(options)) {
      if (value === undefined || value === null) delete merged[key];
      else merged[key] = value;
    }
  }
  if (DATE_COMPONENTS.some((key) => key in merged)) {
    delete merged.dateStyle;
    delete merged.timeStyle;
  }
  return merged as Intl.DateTimeFormatOptions;
}

export function sanitizeNumberOptions(
  options?: Intl.NumberFormatOptions | null,
): Intl.NumberFormatOptions {
  return cleanOptions(options) as Intl.NumberFormatOptions;
}

function tryLocales<T>(locale: string, build: (locale: string) => T): T {
  try {
    return build(locale);
  } catch {
    return build('ar-LY');
  }
}

export function safeFormatDateTime(
  locale: string,
  value: string | number | Date,
  options?: Intl.DateTimeFormatOptions | null,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const sanitized = sanitizeDateTimeOptions(options);
  try {
    return tryLocales(locale, (loc) => new Intl.DateTimeFormat(loc, sanitized).format(date));
  } catch {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Tripoli', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(date);
    } catch {
      return date.toISOString();
    }
  }
}

export function safeFormatNumber(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions | null,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const sanitized = sanitizeNumberOptions(options);
  try {
    return tryLocales(locale, (loc) => new Intl.NumberFormat(loc, sanitized).format(value));
  } catch {
    try {
      return new Intl.NumberFormat('en-GB').format(value);
    } catch {
      return String(value);
    }
  }
}

export function safeRelativeTime(
  locale: string,
  diffSec: number,
  unit: Intl.RelativeTimeFormatUnit,
): string {
  try {
    return tryLocales(locale, (loc) =>
      new Intl.RelativeTimeFormat(loc, { numeric: 'auto', style: 'short' }).format(diffSec, unit));
  } catch {
    return '';
  }
}
