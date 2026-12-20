// The right-click menu and the keyboard shortcut (user-storage-spec.md §7). Both open the add form.
import { canSave, savePage, tabUrl } from './page.js';

const WEB = ['http://*/*', 'https://*/*'];
const MENUS = [
  { id: 'page', title: 'Save page to TrakTrak', contexts: ['page', 'image'], documentUrlPatterns: WEB },
  { id: 'link', title: 'Save link to TrakTrak', contexts: ['link'], targetUrlPatterns: WEB },
  { id: 'selection', title: 'Save page with this text as its note', contexts: ['selection'], documentUrlPatterns: WEB },
];

export async function createMenus() {
  await chrome.contextMenus.removeAll();
  for (const menu of MENUS) chrome.contextMenus.create(menu);
}

export async function menuClicked(info, tab) {
  const key = tab?.id ?? 0;
  // Chrome does not tell a link's text; the form shows the title field for the user to fill in.
  if (info.menuItemId === 'link') return savePage({ key, url: info.linkUrl });
  const page = { key, url: tabUrl(tab) || info.pageUrl, title: tab?.title };
  return savePage(info.menuItemId === 'selection' ? { ...page, note: info.selectionText } : page);
}

export async function commandPressed(command, tab) {
  if (command !== 'save-page' || !tab) return;
  if (canSave(tabUrl(tab))) {
    await savePage({ key: tab.id, url: tabUrl(tab), title: tab.title });
    return;
  }
  // A browser page, not a web page. Chrome clears the mark when the tab goes to another page.
  await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
  await chrome.action.setTitle({ tabId: tab.id, title: 'TrakTrak saves web pages only.' });
}
