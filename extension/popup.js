// The toolbar popup (user-storage-spec.md §7). It only collects the page or the tabs: the hosted
// page saves them, so the extension needs no credentials.
import { collectTabs } from './tabs.js';
import { putBatch } from './batches.js';
import { appOrigin } from './app.js';
import { canSave, openList, savePage, tabUrl } from './page.js';

const $ = (id) => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const selected = await chrome.tabs.query({ highlighted: true, currentWindow: true });
const grouped = tab && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE;
const buttons = [...document.querySelectorAll('button')];

// Runs an action and closes the popup; if it fails, says why and gives the buttons back.
async function run(action) {
  const usable = buttons.filter((button) => !button.disabled);
  for (const button of usable) button.disabled = true;
  try {
    await action();
    window.close();
  } catch (error) {
    $('message').textContent = error.message;
    $('message').classList.add('error');
    for (const button of usable) button.disabled = false;
  }
}

const saveTabs = (query, scope) => run(async () => {
  const batch = await putBatch(await collectTabs(query), scope);
  const params = new URLSearchParams({ ext: chrome.runtime.id, batch });
  await chrome.tabs.create({ url: `${await appOrigin()}/import.html?${params}` });
});

const savable = canSave(tabUrl(tab));
$('save-page').disabled = !savable;
$('save-page').addEventListener('click', () => run(() => savePage({ key: tab.id, url: tabUrl(tab), title: tab.title })));
$('save-selected').hidden = selected.length < 2;
$('save-selected').textContent = `Save ${selected.length} selected tabs`;
$('save-selected').addEventListener('click', () => saveTabs({ highlighted: true, currentWindow: true }, 'selected'));
$('save-group').disabled = !grouped;
$('save-group').title = grouped ? '' : 'The current tab is not in a group.';
$('save-group').addEventListener('click', () => saveTabs({ groupId: tab.groupId }, 'group'));
$('save-all').addEventListener('click', () => saveTabs({ windowType: 'normal' }, 'all'));
$('open-list').addEventListener('click', (event) => {
  event.preventDefault();
  run(openList);
});

// The shortcut the user really has: Chrome leaves it empty if another extension took it.
const { shortcut } = (await chrome.commands.getAll()).find((c) => c.name === 'save-page') ?? {};
const hint = savable ? (shortcut ? `Or press ${shortcut} on any page.` : '') : 'This is not a web page, so it cannot be saved.';
$('page-hint').textContent = hint;
$('page-hint').hidden = !hint;
