import { connectedStore, CHECK_AFTER } from './store.js';
import { h, mountAddForm, connectChoices } from './ui.js';

const root = document.getElementById('root');
const params = new URLSearchParams(location.search);

// Before closing, the check after writing (user-storage-spec.md §3.2.1): if another browser
// overwrote the link meanwhile, it is saved again. If the popup is closed first, the next load
// of the reading list in this browser does it.
async function checkThenClose(store) {
  await new Promise((resolve) => setTimeout(resolve, CHECK_AFTER + 100));
  try {
    const { failed } = await store.check();
    if (failed.length) {
      root.append(h('p', { className: 'status error', role: 'alert' },
        `Another browser changed your list at the same time, and this could not be saved again: ${failed[0].message}`));
      return;
    }
  } catch { /* the reading list checks again when it next loads */ }
  window.close();
}

function start() {
  const store = connectedStore();
  if (!store) {
    root.replaceChildren(connectChoices({ onConnected: start }));
    return;
  }
  mountAddForm(root, {
    store,
    url: params.get('url') ?? '',
    title: params.get('title') ?? '',
    onSaved: () => checkThenClose(store),
    onDisconnected: start,
  });
}

// Never run inside a frame, so another page cannot trick a click on Save.
if (window.top === window) start();
