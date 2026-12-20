// The toolbar popup (user-storage-spec.md §7). It only collects the page or the tabs: the hosted
// page saves them, so the extension needs no credentials.
import { collectTabs } from './tabs.js';
import { putBatch } from './batches.js';
import { appOrigin } from './app.js';
import { LANGUAGES, chosenLanguage, chooseLanguage, loadTexts } from './language.js';
import { canSave, openList, savePage, tabUrl } from './page.js';

const $ = (id) => document.getElementById(id);
const text = await loadTexts();
const chosen = await chosenLanguage();
document.documentElement.lang = chosen || (chrome.i18n.getUILanguage().startsWith('es') ? 'es' : 'en');
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = text(el.dataset.i18n);

$('language').replaceChildren(...[['', text('chromeLanguage')], ...LANGUAGES].map(([code, name]) => new Option(name, code)));
$('language').value = chosen;
$('language').addEventListener('change', async () => {
  await chooseLanguage($('language').value);
  location.reload();
});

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
$('save-selected').textContent = text('saveSelectedCount', selected.length);
$('save-selected').addEventListener('click', () => saveTabs({ highlighted: true, currentWindow: true }, 'selected'));
$('save-group').disabled = !grouped;
$('save-group').title = grouped ? '' : text('notInGroup');
$('save-group').addEventListener('click', () => saveTabs({ groupId: tab.groupId }, 'group'));
$('save-all').addEventListener('click', () => saveTabs({ windowType: 'normal' }, 'all'));
$('open-list').addEventListener('click', (event) => {
  event.preventDefault();
  run(openList);
});

// The shortcut the user really has: Chrome leaves it empty if another extension took it.
const { shortcut } = (await chrome.commands.getAll()).find((c) => c.name === 'save-page') ?? {};
const hint = savable ? (shortcut ? text('shortcutHint', shortcut) : '') : text('notWebPage');
$('page-hint').textContent = hint;
$('page-hint').hidden = !hint;
