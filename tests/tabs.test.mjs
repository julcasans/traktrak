import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectTabs, closeSaved } from '../extension/tabs.js';

function fakeChrome(tabs) {
  const log = { created: 0, removed: [] };
  globalThis.chrome = {
    tabs: {
      query: async (q) => tabs.filter((t) => q.groupId === undefined || t.groupId === q.groupId),
      create: async () => { log.created++; },
      remove: async (ids) => { log.removed.push(...ids); },
    },
    tabGroups: { query: async () => [{ id: 7, title: ' Work ' }, { id: 8, title: '' }] },
    windows: { getAll: async () => [{ id: 1 }] },
  };
  return log;
}
const tab = (id, url, groupId = -1) => ({ id, url, groupId, windowId: 1, title: `t${id}` });

test('group name becomes the category; ungrouped and unnamed go to Inbox', async () => {
  fakeChrome([tab(1, 'https://a.com', 7), tab(2, 'https://b.com', 8), tab(3, 'https://c.com')]);
  assert.deepEqual((await collectTabs({ windowType: 'normal' })).map((i) => i.category), ['Work', 'Inbox', 'Inbox']);
  assert.deepEqual((await collectTabs({ groupId: 7 })).map((i) => i.key), [1]);
});

test('closes only listed tabs still on the saved page, and keeps a window open', async () => {
  const tabs = [tab(1, 'https://a.com'), tab(2, 'https://b.com')];
  let log = fakeChrome(tabs);
  const items = await collectTabs({ windowType: 'normal' });
  tabs[1].url = 'https://moved.com';
  assert.equal(await closeSaved(items, [1, 2]), 1);
  assert.deepEqual([log.removed, log.created], [[1], 0]);
  log = fakeChrome([tab(1, 'https://a.com')]);
  await closeSaved(items, [1]);
  assert.deepEqual([log.removed, log.created], [[1], 1]);
});
