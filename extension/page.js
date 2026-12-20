// Saves one page (user-storage-spec.md §7): opens the hosted add form in a small window. The page
// travels as a batch that the form asks for, not in the address, so it never reaches a server.
import { normalizeUrl } from './shared/core.js';
import { putBatch } from './batches.js';
import { appOrigin } from './app.js';

export const tabUrl = (tab) => tab?.url || tab?.pendingUrl || '';
export const canSave = (url) => normalizeUrl(url) !== null;

// `key` is the tab's ID. The note is the text the user selected, if any.
export async function savePage({ key = 0, url, title = '', note = '' }) {
  const batch = await putBatch([{ key, url, title, category: '', note }], 'page');
  const params = new URLSearchParams({ ext: chrome.runtime.id, batch });
  await chrome.windows.create({
    url: `${await appOrigin()}/add.html?${params}`, type: 'popup', width: 480, height: 720,
  });
}

// Shows the reading list: the tab that already has it, or a new one.
export async function openList() {
  const origin = await appOrigin();
  const open = (await chrome.tabs.query({ windowType: 'normal' })).find((tab) => {
    try {
      const url = new URL(tabUrl(tab));
      return url.origin === origin && url.pathname === '/';
    } catch { return false; }
  });
  if (!open) return chrome.tabs.create({ url: `${origin}/` });
  await chrome.tabs.update(open.id, { active: true });
  return chrome.windows.update(open.windowId, { focused: true });
}
