// Turns tabs into import items and closes the ones that are safely saved (spec §8.2).
import { INBOX, normalizeUrl } from './shared/core.js';
import { tabUrl } from './page.js';

// `query` is what chrome.tabs.query takes: a group, the selected tabs or every normal window.
export async function collectTabs(query) {
  const tabs = await chrome.tabs.query(query);
  const groups = new Map((await chrome.tabGroups.query({})).map((g) => [g.id, (g.title ?? '').trim()]));
  return tabs.map((tab) => ({
    key: tab.id,
    url: tabUrl(tab),
    title: tab.title ?? '',
    // Ungrouped tabs and unnamed groups go to Inbox.
    category: groups.get(tab.groupId) || INBOX,
  }));
}

// Closes only listed tabs that still show the page that was saved.
export async function closeSaved(items, listed) {
  const saved = new Map(items.filter((i) => listed.includes(i.key)).map((i) => [i.key, normalizeUrl(i.url)]));
  const open = await chrome.tabs.query({});
  const closing = open.filter((t) => saved.has(t.id) && normalizeUrl(tabUrl(t)) === saved.get(t.id)).map((t) => t.id);
  if (!closing.length) return 0;
  // Never close every browser window: leave one new tab behind.
  const survivors = open.filter((t) => !closing.includes(t.id));
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (windows.length && !survivors.some((t) => windows.some((w) => w.id === t.windowId))) {
    await chrome.tabs.create({ windowId: windows[0].id });
  }
  await chrome.tabs.remove(closing);
  return closing.length;
}
