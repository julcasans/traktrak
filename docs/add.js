import { createStore } from './store.js';
import { h, mountAddForm } from './ui.js';
import { readSettings } from './settings.js';

const root = document.getElementById('root');
const params = new URLSearchParams(location.search);

function start() {
  const settings = readSettings();
  if (!settings.token) {
    root.replaceChildren(
      h('p', {}, 'No access token in this browser yet. ',
        h('a', { href: './#settings', target: '_blank' }, 'Add it in Settings'), ', then retry.'),
      h('button', { type: 'button', onclick: start }, 'Retry'),
    );
    return;
  }
  mountAddForm(root, {
    store: createStore(settings),
    url: params.get('url') ?? '',
    title: params.get('title') ?? '',
    onSaved: () => setTimeout(() => window.close(), 1200),
  });
}

// Never run inside a frame, so another page cannot trick a click on Save.
if (window.top === window) start();
