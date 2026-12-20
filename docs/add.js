import { extensionLink } from './extension.js';
import { connectedStore, CHECK_AFTER } from './store.js';
import { tr } from './i18n.js';
import { h, mountAddForm, connectChoices } from './ui.js';

const root = document.getElementById('root');
const extension = extensionLink(new URLSearchParams(location.search));

// The bookmarklet sends the page after "#", which browsers never send to a server. Bookmarklets
// installed before 2.1 still use "?". Either way the address is cleared at once and the page kept
// in this tab only, so signing in without a popup (auth.js) does not send it either.
const KEPT = 'traktrak.page';
function pageFromAddress() {
  for (const part of [location.hash.slice(1), location.search.slice(1)]) {
    const params = new URLSearchParams(part);
    if (!params.has('url')) continue;
    const page = { url: params.get('url'), title: params.get('title') ?? '' };
    sessionStorage.setItem(KEPT, JSON.stringify(page));
    history.replaceState(null, '', location.pathname);
    return page;
  }
  try { return JSON.parse(sessionStorage.getItem(KEPT)) ?? {}; } catch { return {}; }
}

// Before closing, the check after writing (user-storage-spec.md §3.2.1): if another browser
// overwrote the link meanwhile, it is saved again. If the popup is closed first, the next load
// of the reading list in this browser does it.
async function checkThenClose(store) {
  await new Promise((resolve) => setTimeout(resolve, CHECK_AFTER + 100));
  try {
    const { failed } = await store.check();
    if (failed.length) {
      root.append(h('p', { className: 'status error', role: 'alert' },
        tr('Another browser changed your list at the same time, and this could not be saved again: {reason}', { reason: failed[0].message })));
      return;
    }
  } catch { /* the reading list checks again when it next loads */ }
  window.close();
}

const sent = extension ? null : pageFromAddress();

async function start() {
  const store = connectedStore();
  if (!store) {
    root.replaceChildren(connectChoices({ onConnected: start }));
    return;
  }
  let page = sent;
  if (extension) {
    try {
      page = await extension.page();
    } catch (error) {
      root.replaceChildren(h('p', { className: 'status error', role: 'alert' }, error.message));
      return;
    }
  }
  mountAddForm(root, {
    store,
    ...page,
    onSaved: () => {
      extension?.keep();
      checkThenClose(store);
    },
    onDisconnected: start,
  });
}

// Never run inside a frame, so another page cannot trick a click on Save.
if (window.top === window) start();
