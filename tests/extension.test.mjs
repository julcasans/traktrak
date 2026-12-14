// The extension's batches and messages (extension/) and the page's side of them (docs/extension.js).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { putBatch, getBatch, KEEP } from '../extension/batches.js';
import { answer } from '../extension/messages.js';
import { APP_ORIGIN, DEV_ORIGIN } from '../extension/app.js';
import { extensionLink, cleanItems, MAX_TABS } from '../docs/extension.js';

let log;
function fakeChrome({ installType = 'normal', tabs = [] } = {}) {
  const session = {};
  log = { removed: [] };
  globalThis.chrome = {
    storage: { session: {
      get: async (key) => ({ [key]: structuredClone(session[key]) }),
      set: async (values) => Object.assign(session, structuredClone(values)),
    } },
    management: { getSelf: async () => ({ installType }) },
    tabs: {
      query: async () => tabs,
      create: async () => {},
      remove: async (ids) => { log.removed.push(...ids); },
    },
    windows: { getAll: async () => [{ id: 1 }] },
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
