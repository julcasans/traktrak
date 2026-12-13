import { createStore } from './shared/store.js';
import { h, mountAddForm, mountSettings } from './shared/ui.js';
import { readSettings, writeSettings } from './storage.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// True when opened from the context menu, as its own window.
const standalone = params.has('window');

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function showAddForm() {
  const settings = await readSettings();
  if (!settings.token) {
    $('add').replaceChildren(h('p', {}, 'Add your access token in Settings below.'));
    $('settings-panel').open = true;
    return;
  }
  const tab = standalone ? null : await currentTab();
  await mountAddForm($('add'), {
    store: createStore(settings),
    url: standalone ? params.get('url') : (tab?.url ?? ''),
    title: standalone ? params.get('title') : (tab?.title ?? ''),
    onSaved: () => setTimeout(() => window.close(), 1200),
  });
}

// Bulk import runs in its own window: a toolbar popup closes as soon as it loses focus.
async function openImport(query) {
  await chrome.windows.create({ url: `import.html?${new URLSearchParams(query)}`, type: 'popup', width: 460, height: 440 });
  window.close();
}

async function setUpBulk() {
  if (standalone) { $('bulk').hidden = true; return; }
  const tab = await currentTab();
  const grouped = tab && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE;
  $('save-group').disabled = !grouped;
  $('save-group').title = grouped ? '' : 'The current tab is not in a group.';
  $('save-group').addEventListener('click', () => openImport({ group: tab.groupId }));
  $('save-all').addEventListener('click', () => openImport({ all: 1 }));
}

await mountSettings($('settings'), {
  load: readSettings,
  save: writeSettings,
  onSaved: () => { $('settings-panel').open = false; showAddForm(); },
});
setUpBulk();
showAddForm();
