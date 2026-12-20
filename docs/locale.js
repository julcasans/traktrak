// Chooses the language and translates the page's own HTML. Every page loads it before its script.
import { setLanguage, language, tr } from './i18n.js';
import es from './es.js';

const DICTIONARIES = { en: {}, es };
export const LANGUAGES = [['en', 'English'], ['es', 'Español']];
const SITE = 'https://traktrak.link/';
const KEY = 'traktrak.language'; // only when the user chose one in Settings

// The user's choice, else the first of the browser's languages that we have, else English.
export function pickLanguage(chosen, preferred = []) {
  const known = (code) => Object.hasOwn(DICTIONARIES, code);
  return [chosen, ...preferred.map((tag) => tag.toLowerCase().split('-')[0])].find((code) => code && known(code)) ?? 'en';
}

export function chosenLanguage() {
  try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; }
}

// '' goes back to the browser's language. The page must be loaded again to show it.
export function chooseLanguage(code) {
  if (code) localStorage.setItem(KEY, code);
  else localStorage.removeItem(KEY);
}

// For dates: the browser's own variant of the language (es-MX, en-GB), if it has one.
export const dateLocale = () => navigator.languages.find((tag) => tag.toLowerCase().split('-')[0] === language()) ?? language();

// Texts and labels in the HTML are keys too. `data-i18n` gives another key where one English word
// needs two translations. Runs before any of the user's data is on the page.
function translatePage() {
  document.documentElement.lang = language();
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.data.trim();
    if (text) node.data = node.data.replace(text, () => tr(node.parentElement.dataset.i18n ?? text));
  }
  for (const name of ['aria-label', 'placeholder']) {
    for (const el of document.querySelectorAll(`[${name}]`)) el.setAttribute(name, tr(el.getAttribute(name)));
  }
  // The public site has the same pages in each language: /help and /es/help.
  for (const link of document.querySelectorAll(`a[href^="${SITE}"]`)) link.href = link.href.replace(SITE, `${SITE}${language()}/`);
}

if (typeof document !== 'undefined') {
  const code = pickLanguage(chosenLanguage(), navigator.languages);
  setLanguage(code, DICTIONARIES[code]);
  if (code !== 'en') translatePage();
}
