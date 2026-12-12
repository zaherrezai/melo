import en from '../locales/en.json';
import fa from '../locales/fa.json';

/** All UI text lives in locales/*.json; code only refers to keys. */
export type Lang = 'en' | 'fa';
export type TextKey = keyof typeof en;

const tables: Record<Lang, Record<string, string>> = { en, fa };
let current: Lang = 'en';

export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'fa', label: 'فارسی' },
];

export function setLang(lang: Lang): void {
  current = lang;
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === 'fa' ? 'rtl' : 'ltr';
}

export function getLang(): Lang {
  return current;
}

export function detectLang(): Lang {
  const saved = localStorage.getItem('melo.lang');
  if (saved === 'en' || saved === 'fa') return saved;
  return navigator.language?.toLowerCase().startsWith('fa') ? 'fa' : 'en';
}

export function t(key: TextKey, params?: Record<string, string | number>): string {
  let s = tables[current][key] ?? tables.en[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replace(`{${k}}`, String(v));
  return s;
}
