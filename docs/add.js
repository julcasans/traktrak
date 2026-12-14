import { connectedStore } from './store.js';
import { mountAddForm, connectChoices } from './ui.js';

const root = document.getElementById('root');
const params = new URLSearchParams(location.search);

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
    onSaved: () => setTimeout(() => window.close(), 1200),
    onDisconnected: start,
  });
}

// Never run inside a frame, so another page cannot trick a click on Save.
if (window.top === window) start();
