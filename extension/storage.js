// The extension keeps its own copy of the settings (spec §3.3).
import { DEFAULTS } from './shared/store.js';

export async function readSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, token: '', ...settings };
}

export const writeSettings = (settings) => chrome.storage.local.set({ settings });
