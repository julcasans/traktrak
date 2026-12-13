// The site keeps its settings in this origin's localStorage (spec §3.3).
import { DEFAULTS } from './store.js';

const KEY = 'pages-to-read-later.settings';

export function readSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* start fresh */ }
  return { ...DEFAULTS, token: '', ...saved };
}

export const writeSettings = (settings) => localStorage.setItem(KEY, JSON.stringify(settings));
