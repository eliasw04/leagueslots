// UI translations. Champion, item, rune and spell names come localized from Riot Data Dragon.
// Every language has a file of its own (i18n/<code>.js). A visitor gets English, which is the fallback for any text
// a language lacks, and the one language they use; the other files are not loaded.
import { store } from './util.js';
import en from './i18n/en.js';

export const LANGS = [
  { code: 'en', flag: '🇬🇧', name: 'English' },
  { code: 'de', flag: '🇩🇪', name: 'Deutsch' },
  { code: 'es', flag: '🇪🇸', name: 'Español' },
  { code: 'fr', flag: '🇫🇷', name: 'Français' },
  { code: 'zh', flag: '🇨🇳', name: '中文' },
  { code: 'ja', flag: '🇯🇵', name: '日本語' },
  { code: 'ko', flag: '🇰🇷', name: '한국어' },
];

// (written out one by one, so that every file is a plain address the browser may load)
const LOADERS = {
  de: () => import('./i18n/de.js'),
  es: () => import('./i18n/es.js'),
  fr: () => import('./i18n/fr.js'),
  zh: () => import('./i18n/zh.js'),
  ja: () => import('./i18n/ja.js'),
  ko: () => import('./i18n/ko.js'),
};
const DICT = { en };
const known = (code) => code === 'en' || Object.hasOwn(LOADERS, code);

let lang = 'en';
export const getLang = () => lang;
// Makes `code` the page's language and remembers the choice. Its texts are loaded first, unless they are there
// already. Should they not load (the connection dropped), the page keeps the language it has and nothing is
// remembered. → the language in effect afterwards.
export async function setLang(code) {
  const want = known(code) ? code : 'en';
  if (!DICT[want]) {
    try { DICT[want] = (await LOADERS[want]()).default; } catch { return lang; }
  }
  lang = want;
  document.documentElement.lang = lang;
  store.set('ls_lang', lang);
  return lang;
}
export function detectLang() {
  const saved = store.get('ls_lang', null);
  if (saved && known(saved)) return saved;
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return known(nav) ? nav : 'en';
}

export function t(key, vars) {
  let s = DICT[lang][key] ?? en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return s;
}
