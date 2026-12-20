// The extension's batches and messages (extension/) and the page's side of them (docs/extension.js).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { putBatch, getBatch, KEEP } from '../extension/batches.js';
import { answer } from '../extension/messages.js';
import { savePage, openList } from '../extension/page.js';
import { createMenus, menuClicked, commandPressed } from '../extension/menus.js';
import { chooseLanguage, loadTexts } from '../extension/language.js';
import { APP_ORIGIN, DEV_ORIGIN } from '../extension/app.js';
import { extensionLink, cleanItems, MAX_TABS } from '../docs/extension.js';

let log;
function fakeChrome({ installType = 'normal', tabs = [] } = {}) {
  const session = {};
  const local = {};
  log = { menus: [], titles: [], removed: [], windows: [], tabs: [], shown: [], badges: [] };
  globalThis.chrome = {
    storage: { session: {
      get: async (key) => ({ [key]: structuredClone(session[key]) }),
      set: async (values) => Object.assign(session, structuredClone(values)),
    }, local: {
      get: async (key) => ({ [key]: local[key] }),
      set: async (values) => Object.assign(local, values),
      remove: async (key) => { delete local[key]; },
    } },
    contextMenus: { removeAll: async () => { log.menus = []; }, create: ({ title }) => { log.menus.push(title); } },
    management: { getSelf: async () => ({ installType }) },
    tabs: {
      query: async () => tabs,
      create: async ({ url }) => { log.tabs.push(url); },
      update: async (id) => { log.shown.push(id); },
      remove: async (ids) => { log.removed.push(...ids); },
    },
    windows: {
      getAll: async () => [{ id: 1 }],
      create: async (options) => { log.windows.push(options); },
      update: async () => {},
    },
    i18n: { getMessage: (key) => key },
    runtime: { id: 'a'.repeat(32), getURL: (path) => path },
    action: { setBadgeText: async ({ text }) => { log.badges.push(text); }, setTitle: async ({ title }) => { log.titles.push(title); } },
  };
}
beforeEach(() => fakeChrome());

const items = [
  { key: 1, url: 'https://a.com', title: 'A', category: 'Work' },
  { key: 2, url: 'https://b.com', title: 'B', category: 'Work' },
];
const app = { origin: APP_ORIGIN };

test('a batch is kept for an hour', async () => {
  const id = await putBatch(items, 'group', 1000);
  assert.deepEqual(await getBatch(id, 1000 + KEEP - 1), { items, scope: 'group', at: 1000 });
  assert.equal(await getBatch(id, 1000 + KEEP), null);
  assert.equal(await getBatch('nope'), null);
});

test('only the hosted page gets the tabs; the dev server only from an unpacked copy', async () => {
  const batch = await putBatch(items, 'all');
  assert.deepEqual(await answer({ type: 'batch', batch }, app), { items, scope: 'all' });
  for (const origin of ['https://evil.example', DEV_ORIGIN, undefined]) {
    assert.match((await answer({ type: 'batch', batch }, { origin })).error, /may not/);
  }
  fakeChrome({ installType: 'development' });
  const dev = await putBatch(items, 'all');
  assert.deepEqual((await answer({ type: 'batch', batch: dev }, { origin: DEV_ORIGIN })).items, items);
});

test('close shuts only listed tabs of the batch that still show the saved page, then forgets it', async () => {
  fakeChrome({ tabs: [
    { id: 1, url: 'https://a.com', windowId: 1 },
    { id: 2, url: 'https://moved.com', windowId: 1 },
    { id: 9, url: 'https://other.com', windowId: 1 },
    { id: 10, url: 'https://app.traktrak.link/import.html', windowId: 1 },
  ] });
  const batch = await putBatch(items, 'all');
  assert.deepEqual(await answer({ type: 'close', batch, listed: [1, 2, 9] }, app), { closed: 1 });
  assert.deepEqual(log.removed, [1]);
  assert.deepEqual(await answer({ type: 'close', batch, listed: [1] }, app), { error: 'gone' });
});

test('keep forgets the batch without closing anything', async () => {
  const batch = await putBatch(items, 'all');
  assert.deepEqual(await answer({ type: 'keep', batch }, app), { ok: true });
  assert.deepEqual(log.removed, []);
  assert.deepEqual(await answer({ type: 'batch', batch }, app), { error: 'gone' });
});

// What the add form receives for the window that was just opened.
async function opened() {
  const [{ url, type }] = log.windows;
  assert.equal(type, 'popup');
  const { origin, pathname, searchParams } = new URL(url);
  assert.deepEqual([origin, pathname, [...searchParams.keys()]], [APP_ORIGIN, '/add.html', ['ext', 'batch']]);
  const { items: [{ url: saved, title, note }], scope } = await answer({ type: 'batch', batch: searchParams.get('batch') }, app);
  assert.equal(scope, 'page');
  return { url: saved, title, note };
}
const tab = { id: 5, url: 'https://a.com/x', title: 'A' };

test('one page opens the add form, with the page in the batch and not in the address', async () => {
  await savePage({ key: 5, url: tab.url, title: 'A' });
  assert.deepEqual(await opened(), { url: tab.url, title: 'A', note: '' });
});

test('the menu saves the page, a link, or the page with the selected text as its note', async () => {
  for (const [info, expected] of [
    [{ menuItemId: 'page' }, { url: tab.url, title: 'A', note: '' }],
    [{ menuItemId: 'link', linkUrl: 'https://b.com' }, { url: 'https://b.com', title: '', note: '' }],
    [{ menuItemId: 'selection', selectionText: 'a quote' }, { url: tab.url, title: 'A', note: 'a quote' }],
  ]) {
    fakeChrome();
    await menuClicked(info, tab);
    assert.deepEqual(await opened(), expected);
  }
});

test('the shortcut saves web pages and marks the button on any other', async () => {
  await commandPressed('save-page', { id: 1, url: 'chrome://settings' });
  assert.deepEqual([log.windows.length, log.badges], [0, ['!']]);
  await commandPressed('save-page', tab);
  assert.equal((await opened()).url, tab.url);
});

test('the list opens in the tab that already has it, or in a new one', async () => {
  await openList();
  assert.deepEqual(log.tabs, [`${APP_ORIGIN}/`]);
  fakeChrome({ tabs: [{ id: 3, url: `${APP_ORIGIN}/import?batch=1` }, { id: 4, url: `${APP_ORIGIN}/#tags`, windowId: 1 }] });
  await openList();
  assert.deepEqual([log.tabs, log.shown], [[], [4]]);
});

test('texts come in Chrome\'s language, or in the one chosen in the popup', async (t) => {
  t.mock.method(globalThis, 'fetch', async (path) => new Response(await readFile(new URL(`../extension/${path}`, import.meta.url))));
  assert.equal((await loadTexts())('savePage'), 'savePage'); // the fake chrome.i18n gives the key
  await chooseLanguage('es');
  assert.equal((await loadTexts())('saveSelectedCount', 3), 'Guardar 3 pestañas seleccionadas');
  // Two runs at once leave one set of menus.
  await Promise.all([createMenus(), createMenus()]);
  assert.deepEqual(log.menus, ['Guardar página en TrakTrak', 'Guardar enlace en TrakTrak', 'Guardar página con este texto como nota']);
  assert.equal(log.titles.at(-1), 'Guardar en TrakTrak');
  await commandPressed('save-page', { id: 1, url: 'chrome://settings' });
  assert.equal(log.titles.at(-1), 'TrakTrak solo guarda páginas web.');
  await chooseLanguage('');
  assert.equal((await loadTexts())('savePage'), 'savePage');
  await chooseLanguage('xx'); // unknown: Chrome's
  assert.equal((await loadTexts())('savePage'), 'savePage');
});

// --- the page's side ---

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const BATCH = '0f8c5a4e-2b1d-4c3a-9e7f-112233445566';
const params = (ext = EXT, batch = BATCH) => new URLSearchParams({ ext, batch });

function fakeRuntime(handler) {
  const runtime = {
    lastError: undefined,
    sent: [],
    sendMessage(ext, message, callback) {
      runtime.sent.push([ext, message]);
      Promise.resolve(handler(message)).then((reply) => {
        runtime.lastError = reply === undefined ? { message: 'Could not establish connection.' } : undefined;
        callback(reply);
        runtime.lastError = undefined;
      });
    },
  };
  return runtime;
}

test('the page needs a valid extension ID, batch ID and a browser that can message extensions', () => {
  const runtime = fakeRuntime(() => ({}));
  assert.ok(extensionLink(params(), runtime));
  assert.equal(extensionLink(params('ABC'), runtime), null);
  assert.equal(extensionLink(params(EXT, 'x'), runtime), null);
  assert.equal(extensionLink(params(), undefined), null);
});

test('the page asks for the batch and close with the batch ID, and explains failures', async () => {
  const runtime = fakeRuntime((m) => (m.type === 'batch' ? { items, scope: 'group' } : { closed: 2 }));
  const link = extensionLink(params(), runtime);
  assert.deepEqual(await link.batch(), { items, scope: 'group' });
  assert.equal(await link.close([1, 2]), 2);
  assert.deepEqual(runtime.sent.map(([ext, m]) => [ext, m.type, m.batch]), [[EXT, 'batch', BATCH], [EXT, 'close', BATCH]]);

  await assert.rejects(extensionLink(params(), fakeRuntime(() => undefined)).batch(), /did not answer/);
  await assert.rejects(extensionLink(params(), fakeRuntime(() => ({ error: 'gone' }))).batch(), /no longer waiting/);
});

test('the add form gets one page, with plain values only', async () => {
  const page = (sent) => extensionLink(params(), fakeRuntime(() => ({ items: sent, scope: 'page' }))).page();
  assert.deepEqual(await page([{ key: 5, url: 'https://a.com', title: 'A', note: 'a quote' }]), { url: 'https://a.com', title: 'A', note: 'a quote' });
  assert.deepEqual(await page([{ key: 5, url: 'https://a.com', note: {} }]), { url: 'https://a.com', title: '', note: '' });
  await assert.rejects(page([]), /no page/);
});

test('only plain tab values get through, and not too many', () => {
  assert.deepEqual(cleanItems([
    { key: 1, url: 'https://a.com', title: 'A', category: 'Work', extra: '<b>' },
    { key: 'x', url: 'https://b.com' },
    { key: 3, url: 42 },
    null,
    { key: 4, url: 'https://c.com' },
  ]), [
    { key: 1, url: 'https://a.com', title: 'A', category: 'Work' },
    { key: 4, url: 'https://c.com', title: '', category: '' },
  ]);
  assert.throws(() => cleanItems('nope'), /not a list/);
  assert.throws(() => cleanItems(Array(MAX_TABS + 1).fill(items[0])), /more than/);
});
