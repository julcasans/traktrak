const MENU = 'save-to-reading-list';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU, title: 'Save to reading list', contexts: ['page', 'link'] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU) return;
  const isLink = Boolean(info.linkUrl);
  const params = new URLSearchParams({
    url: isLink ? info.linkUrl : (info.pageUrl ?? tab?.url ?? ''),
    // Chrome does not expose a link's text, so use the selection or leave it blank.
    title: isLink ? (info.selectionText ?? '') : (tab?.title ?? ''),
    window: '1',
  });
  chrome.windows.create({ url: `popup.html?${params}`, type: 'popup', width: 440, height: 700 });
});
