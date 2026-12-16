import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Check, Globe } from 'lucide-react';
import { safeStorage } from '../utils/storage';
import arMain from './locales/ar/main';
import arSecondary from './locales/ar/secondary';
import arLegal from './locales/ar/legal';

export type Lang = 'ar' | 'en' | 'fr';
export type Dict = Record<string, string>;
export const LANGS: { code: Lang; label: string; native: string }[] = [
  { code: 'ar', label: 'العربية', native: 'العربية' },
  { code: 'en', label: 'English', native: 'English' },
  { code: 'fr', label: 'Français', native: 'Français' },
];
const STORAGE_KEY = 'lyd_lang';
const arDict: Dict = { ...arMain, ...arSecondary, ...arLegal };

export function normalizeLang(value?: string | null): Lang | null {
  if (!value) return null;
  const base = value.toLowerCase().split(/[-_]/)[0];
  return base === 'ar' || base === 'en' || base === 'fr' ? base : null;
}

/** Smart first-visit detection: saved choice > ?lang= > browser languages > Arabic. */
export function detectLang(
  saved?: string | null,
  query?: string | null,
  browserLanguages: readonly string[] = [],
): Lang {
  return normalizeLang(saved) ?? normalizeLang(query) ??
    browserLanguages.map(normalizeLang).find(Boolean) ?? 'ar';
}

async function loadDict(lang: Lang): Promise<Dict> {
  if (lang === 'ar') return arDict;
  const [main, secondary, legal] = lang === 'en'
    ? await Promise.all([import('./locales/en/main'), import('./locales/en/secondary'), import('./locales/en/legal')])
    : await Promise.all([import('./locales/fr/main'), import('./locales/fr/secondary'), import('./locales/fr/legal')]);
  return { ...main.default, ...secondary.default, ...legal.default };
}

interface I18nValue {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  locale: string;
  setLang: (lang: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  itemName: (id: string, fallback?: string) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatDateTime: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  relativeTime: (value?: string | null) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

function initialLang(): Lang {
  if (typeof window === 'undefined') return 'ar';
  return detectLang(
    safeStorage.getItem(STORAGE_KEY),
    new URLSearchParams(window.location.search).get('lang'),
    navigator.languages?.length ? navigator.languages : [navigator.language],
  );
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [dict, setDict] = useState<Dict>(arDict);

  useEffect(() => {
    let alive = true;
    loadDict(lang).then((loaded) => { if (alive) setDict(loaded); }).catch(() => { if (alive) setDict(arDict); });
    return () => { alive = false; };
  }, [lang]);

  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const locale = lang === 'ar' ? 'ar-LY' : lang === 'fr' ? 'fr-FR' : 'en-GB';

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    const title = dict['meta.title'];
    if (title) document.title = title;
    const desc = document.querySelector('meta[name="description"]');
    if (desc && dict['meta.description']) desc.setAttribute('content', dict['meta.description']);
    document.querySelector('meta[property="og:locale"]')?.setAttribute(
      'content', lang === 'ar' ? 'ar_LY' : lang === 'fr' ? 'fr_FR' : 'en_GB');
  }, [lang, dir, dict]);

  const setLang = useCallback((next: Lang) => {
    safeStorage.setItem(STORAGE_KEY, next);
    setLangState(next);
  }, []);

  const t = useCallback((key: string, vars?: Record<string, string | number>) => {
    let text = dict[key] ?? arDict[key] ?? key;
    if (vars) for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
    return text;
  }, [dict]);

  const value = useMemo<I18nValue>(() => ({
    lang, dir, locale, setLang, t,
    itemName: (id, fallback) => dict[`item.${id}`] ?? arDict[`item.${id}`] ?? fallback ?? id.replace(/_/g, ' '),
    formatNumber: (v, options) => new Intl.NumberFormat(locale, options).format(v),
    formatDateTime: (v, options) => new Intl.DateTimeFormat(locale, {
      timeZone: 'Africa/Tripoli', dateStyle: 'medium', timeStyle: 'short', ...options,
    }).format(new Date(v)),
    relativeTime: (v) => {
      if (!v || !Number.isFinite(Date.parse(v))) return t('common.unavailable');
      const diffSec = Math.round((Date.parse(v) - Date.now()) / 1000);
      const abs = Math.abs(diffSec);
      const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
      if (abs < 45) return t('common.justNow');
      if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
      if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
      return rtf.format(Math.round(diffSec / 86400), 'day');
    },
  }), [lang, dir, locale, setLang, t, dict]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}

/** Compact language switcher; native names need no translation. */
export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={`inline-flex items-center rounded-lg border border-white/10 overflow-hidden ${className}`}
      role="group" aria-label={t('lang.label')}>
      {LANGS.map(({ code, native }) => (
        <button key={code} type="button" onClick={() => setLang(code)}
          aria-pressed={lang === code}
          className={`px-1.5 sm:px-2 py-1.5 text-[11px] font-bold transition-colors ${lang === code ? 'bg-emerald-500 text-black' : 'text-zinc-300 hover:bg-white/10'}`}>
          {code === 'ar' ? 'ع' : code.toUpperCase()}
          <span className="sr-only">{native}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Wide language card for the More tab/menu: full native names with a globe,
 * discoverable by a visitor who does not read the current language.
 * The heading always names all three languages for the same reason.
 */
export function LanguageCard({ className = '' }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <section className={`language-card ${className}`} aria-label={t('lang.label')}>
      <div className="language-card-heading">
        <Globe aria-hidden="true" />
        <span>اللغة · Language · Langue</span>
      </div>
      <div className="language-card-options" role="group" aria-label={t('lang.label')}>
        {LANGS.map(({ code, native }) => (
          <button key={code} type="button" lang={code} onClick={() => setLang(code)}
            aria-pressed={lang === code}
            className={lang === code ? 'is-active' : ''}>
            <span>{native}</span>
            {lang === code && <Check aria-hidden="true" />}
          </button>
        ))}
      </div>
    </section>
  );
}
