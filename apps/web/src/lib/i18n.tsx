import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError } from './api';
import { ar, en, type Key } from './dict';

export type Lang = 'ar' | 'en';
type TFn = (key: Key | (string & {}), fallback?: string) => string;
interface Ctx { lang: Lang; t: TFn; toggle: () => void; setLang: (l: Lang) => void; dir: 'rtl' | 'ltr'; locale: string; fmt: Fmt; errText: (e: unknown) => string }
export interface Fmt { date: (d: string | Date | null | undefined) => string; dateTime: (d: string | Date | null | undefined) => string; time: (d: string | Date | null | undefined) => string; money: (v: string | number | null | undefined) => string; num: (v: number) => string }
const dicts: Record<Lang, Record<string, string>> = { ar, en };
const noop = () => {};
const fallbackCtx: Ctx = { lang: 'ar', t: (k, f) => ar[k as Key] ?? f ?? k, toggle: noop, setLang: noop, dir: 'rtl', locale: 'ar-EG-u-nu-latn', fmt: makeFmt('ar-EG-u-nu-latn'), errText: (e) => String(e) };
const C = createContext<Ctx>(fallbackCtx);

function makeFmt(locale: string): Fmt {
  const d = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }), dt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }), tm = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  const n = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), i = new Intl.NumberFormat(locale);
  const w = (f: Intl.DateTimeFormat) => (v: string | Date | null | undefined) => (v ? f.format(new Date(v)) : '—');
  return { date: w(d), dateTime: w(dt), time: w(tm), money: (v) => n.format(Number(v ?? 0)), num: (v) => i.format(v) };
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('lang') as Lang) || 'ar'); // UI preference only
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = dir; localStorage.setItem('lang', lang); }, [lang, dir]);
  const t = useCallback<TFn>((key, fallback) => dicts[lang][key] ?? dicts.en[key] ?? fallback ?? key, [lang]);
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  const value = useMemo<Ctx>(() => ({
    lang, t, dir, locale, fmt: makeFmt(locale), setLang: setLangState, toggle: () => setLangState(lang === 'ar' ? 'en' : 'ar'),
    // Server messages are English; translate by error code when we have one, otherwise show the server's message.
    errText: (e) => (e instanceof ApiError ? (dicts[lang][`err.${e.code}`] ?? e.message) : e instanceof Error ? e.message : String(e)),
  }), [lang, t, dir, locale]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
export const useT = () => useContext(C);
/** Label lookup for server enums, e.g. label('fs', 'DRAFT'). */
export const useLabel = () => { const { t } = useT(); return (prefix: string, value: string | null | undefined) => (value ? t(`${prefix}.${value}`, value) : '—'); };
