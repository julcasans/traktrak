// The right-click menu and the keyboard shortcut (user-storage-spec.md §7). Both open the add form.
import { canSave, savePage, tabUrl } from './page.js';
import { loadTexts } from './language.js';

const WEB = ['http://*/*', 'https://*/*'];
const menus = (text) => [
  { id: 'page', title: text('menuPage'), contexts: ['page', 'image'], documentUrlPatterns: WEB },
  { id: 'link', title: text('menuLink'), contexts: ['link'], targetUrlPatterns: WEB },
  { id: 'selection', title: text('menuSelection'), contexts: ['selection'], documentUrlPatterns: WEB },
];

// Writes the menu and the button's tooltip in the current language. One run at a time, because two
// at once would create the same menu twice.
let running = Promise.resolve();
export function createMenus() {
  running = running.catch(() => {}).then(async () => {
    const text = await loadTexts();
    await chrome.contextMenus.removeAll();
    for (const menu of menus(text)) chrome.contextMenus.create(menu);
    await chrome.action.setTitle({ title: text('saveToTrakTrak') });
  });
  return running;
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
  const text = await loadTexts();
  // A browser page, not a web page. Chrome clears the mark when the tab goes to another page.
  await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
  await chrome.action.setTitle({ tabId: tab.id, title: text('webPagesOnly') });
}
