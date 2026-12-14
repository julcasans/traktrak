// The two bulk actions (user-storage-spec.md §7). The popup only collects the tabs: the hosted
// page saves them, so the extension needs no credentials.
import { collectTabs } from './tabs.js';
import { putBatch } from './batches.js';
import { appOrigin } from './app.js';

const $ = (id) => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const grouped = tab && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE;

async function save(groupId) {
  $('save-group').disabled = $('save-all').disabled = true;
  try {
    const items = await collectTabs(groupId);
    const batch = await putBatch(items, groupId === null ? 'all' : 'group');
    const params = new URLSearchParams({ ext: chrome.runtime.id, batch });
    await chrome.tabs.create({ url: `${await appOrigin()}/import.html?${params}` });
    window.close();
  } catch (error) {
    $('message').textContent = error.message;
    $('message').classList.add('error');
    $('save-group').disabled = !grouped;
    $('save-all').disabled = false;
  }
}

$('save-group').disabled = !grouped;
$('save-group').title = grouped ? '' : 'The current tab is not in a group.';
$('save-group').addEventListener('click', () => save(tab.groupId));
$('save-all').addEventListener('click', () => save(null));
$('bookmarklet').addEventListener('click', async (event) => {
  event.preventDefault();
  await chrome.tabs.create({ url: `${await appOrigin()}/bookmarklet.html` });
  window.close();
});
