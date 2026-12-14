import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../docs/core.js';
import { createStore, MAX_ATTEMPTS, WRITE_LOG, CHECK_AFTER } from '../docs/store.js';

const { emptyData } = core;
const json = (status, body) => ({
  ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body),
});

// A tiny in-memory Dropbox app folder.
function fakeDropbox({ text = null, conflicts = 0, expired = [] } = {}) {
  const state = { text, rev: text === null ? null : 'r1', n: 1, uploads: [], tokens: [], left: conflicts };
  const bump = () => { state.rev = `r${++state.n}`; };
  state.fetch = async (url, options) => {
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'POST');
    const token = options.headers.Authorization.replace('Bearer ', '');
    state.tokens.push(token);
    if (expired.includes(token)) return json(401, { error_summary: 'expired_access_token/' });
    const arg = JSON.parse(options.headers['Dropbox-API-Arg'] ?? 'null');
    if (url === 'https://content.dropboxapi.com/2/files/download') {
      assert.equal(arg.path, '/links.json');
      if (state.text === null) return json(409, { error_summary: 'path/not_found/..' });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'Dropbox-API-Result': JSON.stringify({ rev: state.rev }) }),
        text: async () => state.text,
      };
    }
    if (url === 'https://content.dropboxapi.com/2/files/upload') {
      assert.equal(arg.path, '/links.json');
      assert.equal(arg.strict_conflict, true);
      assert.equal(arg.autorename, false);
      if (state.left-- > 0) {
        // Another browser wrote first.
        state.text ??= JSON.stringify(emptyData());
        bump();
      }
      const based = arg.mode['.tag'] === 'add' ? null : arg.mode.update;
      if (based !== state.rev) return json(409, { error_summary: 'path/conflict/file/..' });
      state.text = options.body;
      bump();
      state.uploads.push(options.body);
      return json(200, { rev: state.rev });
    }
    if (url === 'https://api.dropboxapi.com/2/users/get_current_account') {
      return json(200, { name: { display_name: 'Ana' }, email: 'ana@example.com' });
    }
    throw new Error(`unexpected ${url}`);
  };
  return state;
}

// localStorage, in memory.
export function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

const makeStore = (box, { tokens = ['t'], provider = 'dropbox', storage = memoryStorage(), clock = { now: 1e12 } } = {}) => {
  const given = [];
  const store = createStore({
    provider,
    getToken: async ({ force }) => { given.push(force); return force ? tokens.at(-1) : tokens[0]; },
  }, { fetchFn: box.fetch, wait: async () => {}, storage, clock: () => clock.now, cache: new Map() });
  return Object.assign(store, { given, storage, clock });
};
const add = (data) => core.addLink(data, { url: 'https://a.com', title: 'é 漢 🚀' });
const saved = (box) => JSON.parse(box.text);

test('load: a missing file is an empty list with no version', async () => {
  const { data, version } = await makeStore(fakeDropbox()).load();
  assert.deepEqual(data, emptyData());
  assert.equal(version, null);
});

test('commit creates the file only if it still does not exist, keeps UTF-8, logs the write', async () => {
  const box = fakeDropbox();
  const store = makeStore(box);
  const { result } = await store.commit(add);
  assert.equal(box.uploads.length, 1);
  assert.equal(saved(box).links[0].title, 'é 漢 🚀');
  assert.equal(saved(box).writes.length, 1);
  assert.equal((await store.load()).data.links[0].id, result.id);
});

test('commit retries after a conflict and writes once', async () => {
  const box = fakeDropbox({ text: JSON.stringify(emptyData()), conflicts: 2 });
  await makeStore(box).commit(add);
  assert.equal(box.uploads.length, 1);
  assert.equal(saved(box).links.length, 1);
});

test('commit gives up after the retry limit', async () => {
  const box = fakeDropbox({ text: JSON.stringify(emptyData()), conflicts: MAX_ATTEMPTS });
  await assert.rejects(makeStore(box).commit(add), /kept changing/);
  assert.equal(box.uploads.length, 0);
});

test('commit writes nothing when the change changes nothing, and never overwrites a bad file', async () => {
  const box = fakeDropbox({ text: JSON.stringify(emptyData()) });
  assert.equal((await makeStore(box).commit(() => 'same')).written, false);
  assert.equal(box.uploads.length, 0);
  for (const text of [JSON.stringify({ version: 2 }), '{ not json']) {
    const bad = fakeDropbox({ text });
    await assert.rejects(makeStore(bad).commit(add), /version 1|not valid JSON/);
    assert.equal(bad.uploads.length, 0);
  }
});

test('the write log carries earlier IDs forward and keeps the last ones', async () => {
  const old = Array.from({ length: WRITE_LOG }, (_, i) => `w${i}`);
  const box = fakeDropbox({ text: JSON.stringify({ ...emptyData(), writes: old }) });
  await makeStore(box).commit(add);
  const { writes } = saved(box);
  assert.equal(writes.length, WRITE_LOG);
  assert.deepEqual(writes.slice(0, -1), old.slice(1));
  assert.ok(!old.includes(writes.at(-1)));
});

test('an expired access token is renewed once, then the request is repeated', async () => {
  const box = fakeDropbox({ text: JSON.stringify(emptyData()), expired: ['old'] });
  const store = makeStore(box, { tokens: ['old', 'new'] });
  await store.load();
  assert.deepEqual(store.given, [false, true]);
  assert.deepEqual(box.tokens, ['old', 'new']);
});

test('a provider that cannot be reached gives a plain message', async () => {
  const store = createStore({ provider: 'dropbox', getToken: async () => 't' }, {
    fetchFn: async () => { throw new TypeError('Failed to fetch'); },
  });
  await assert.rejects(store.load(), /Dropbox could not be reached/);
});

test('account names the signed-in user', async () => {
  assert.deepEqual(await makeStore(fakeDropbox()).account(), { name: 'Ana', email: 'ana@example.com' });
});

// --- Google Drive ---------------------------------------------------------------------------

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

// Files the app created in Drive. `ignoreIfMatch` plays a Drive that stopped honouring If-Match.
function fakeDrive({ ignoreIfMatch = false } = {}) {
  const s = { files: new Map(), n: 0, calls: [], uploads: 0 };
  s.add = (props) => {
    const id = `f${++s.n}`;
    s.files.set(id, { id, created: s.n, trashed: false, etag: `"e${s.n}"`, ...props });
    return id;
  };
  s.list = () => [...s.files.values()].filter((f) => f.mark === 'list' && !f.trashed);
  s.fetch = async (url, options = {}) => {
    const u = new URL(url);
    const method = options.method ?? 'GET';
    assert.equal(options.cache, 'no-store');
    assert.match(options.headers.Authorization, /^Bearer /);
    s.calls.push(`${method} ${u.pathname}`);
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const mark = u.searchParams.get('q').match(/value='(\w+)'/)[1];
      assert.equal(u.searchParams.get('orderBy'), 'createdTime');
      const files = [...s.files.values()].filter((f) => f.mark === mark && !f.trashed).sort((a, b) => a.created - b.created);
      return reply(200, { files: files.map((f) => ({ id: f.id })) });
    }
    if (u.pathname === '/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(options.body);
      assert.equal(meta.mimeType, 'application/vnd.google-apps.folder');
      return reply(200, { id: s.add({ name: meta.name, mark: meta.appProperties.traktrak }) });
    }
    if (u.pathname === '/upload/drive/v3/files' && method === 'POST') {
      assert.equal(u.searchParams.get('uploadType'), 'multipart');
      const boundary = options.headers['Content-Type'].match(/boundary=(.+)$/)[1];
      const [, metaPart, textPart] = options.body.split(`--${boundary}`);
      const content = (part) => part.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const meta = JSON.parse(content(metaPart));
      s.beforeCreate?.();
      return reply(200, { id: s.add({ name: meta.name, mark: meta.appProperties.traktrak, parents: meta.parents, text: content(textPart) }) });
    }
    if (u.pathname === '/drive/v3/about') return reply(200, { user: { displayName: 'Ana', emailAddress: 'ana@example.com' } });
    const [, upload, api, id] = u.pathname.match(/^\/(upload\/)?drive\/(v2|v3)\/files\/(\w+)$/) ?? [];
    const file = s.files.get(id);
    if (!file) return reply(404, { error: { message: 'File not found' } });
    if (method === 'GET' && api === 'v2') return reply(200, { etag: file.etag, labels: { trashed: file.trashed } });
    if (method === 'GET' && u.searchParams.get('alt') === 'media') return reply(200, file.text);
    if (method === 'PUT' && upload) {
      assert.equal(api, 'v2', 'v3 ignores If-Match');
      const ifMatch = options.headers['If-Match'];
      assert.ok(ifMatch && ifMatch !== '*');
      if (!ignoreIfMatch && ifMatch !== file.etag) return reply(412, { error: { message: 'Precondition Failed' } });
      file.text = options.body;
      file.etag = `"e${++s.n}"`;
      s.uploads++;
      return reply(200, { etag: file.etag });
    }
    if (method === 'PATCH') {
      Object.assign(file, JSON.parse(options.body));
      return reply(200, {});
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return s;
}

const driveStore = (drive, options) => makeStore(drive, { provider: 'google', ...options });
const driveText = (drive) => JSON.parse(drive.list()[0].text);

test('Drive: creates the folder and the file in one request, then writes with If-Match on v2', async () => {
  const drive = fakeDrive();
  const store = driveStore(drive);
  assert.equal((await store.load()).version, null);
  await store.commit(add);
  const [file] = drive.list();
  const folder = [...drive.files.values()].find((f) => f.mark === 'folder');
  assert.deepEqual([folder.name, file.name, file.parents], ['TrakTrak', 'links.json', [folder.id]]);
  assert.equal(driveText(drive).links[0].title, 'é 漢 🚀');
  await store.commit((d) => core.addLink(d, { url: 'https://b.com' }));
  assert.equal(drive.uploads, 1);
  assert.equal(driveText(drive).links.length, 2);
  assert.equal(await store.folderUrl(), `https://drive.google.com/drive/folders/${folder.id}`);
  assert.deepEqual(await store.account(), { name: 'Ana', email: 'ana@example.com' });
});

test('Drive: reads the etag before the content', async () => {
  const drive = fakeDrive();
  drive.add({ name: 'links.json', mark: 'list', text: JSON.stringify(emptyData()) });
  await driveStore(drive).load();
  const reads = drive.calls.filter((c) => c.startsWith('GET /drive/v2/files/') || c.startsWith('GET /drive/v3/files/'));
  assert.deepEqual(reads, ['GET /drive/v2/files/f1', 'GET /drive/v3/files/f1']);
});

test('Drive: a write over a changed file is retried on the new version', async () => {
  const drive = fakeDrive();
  const id = drive.add({ name: 'links.json', mark: 'list', text: JSON.stringify(emptyData()) });
  const store = driveStore(drive);
  let once = true;
  await store.commit((d) => {
    if (once) { drive.files.get(id).etag = '"other"'; once = false; } // another browser wrote meanwhile
    return add(d);
  });
  assert.equal(drive.calls.filter((c) => c.startsWith('PUT')).length, 2);
  assert.equal(driveText(drive).links.length, 1);
});

test('Drive: two browsers creating the file at once keep the older one', async () => {
  const drive = fakeDrive();
  drive.beforeCreate = () => {
    drive.beforeCreate = null;
    const other = core.emptyData();
    core.addLink(other, { url: 'https://other.com' });
    drive.add({ name: 'links.json', mark: 'list', text: JSON.stringify(other) });
  };
  await driveStore(drive).commit(add);
  const [kept, ...rest] = drive.list();
  assert.equal(rest.length, 0, 'ours went to the trash');
  assert.deepEqual(JSON.parse(kept.text).links.map((l) => l.url), ['https://other.com/', 'https://a.com/']);
});

test('Drive: a file moved to the trash is like no file', async () => {
  const drive = fakeDrive();
  const id = drive.add({ name: 'links.json', mark: 'list', text: JSON.stringify(emptyData()) });
  const store = driveStore(drive);
  await store.load();
  drive.files.get(id).trashed = true;
  assert.equal((await store.load()).version, null);
});

// --- OneDrive -------------------------------------------------------------------------------

function fakeOneDrive() {
  const s = { file: null, n: 0, calls: [] };
  const ROOT = '/v1.0/me/drive/special/approot';
  s.fetch = async (url, options = {}) => {
    const u = new URL(url);
    const method = options.method ?? 'GET';
    const path = decodeURIComponent(u.pathname);
    assert.equal(options.cache, 'no-store');
    s.calls.push(`${method} ${path}`);
    if (method === 'GET' && path === `${ROOT}:/links.json`) {
      return s.file ? reply(200, { id: s.file.id, eTag: s.file.eTag }) : reply(404, { error: { code: 'itemNotFound' } });
    }
    if (method === 'PUT' && path === `${ROOT}:/links.json:/content`) {
      assert.equal(u.searchParams.get('@microsoft.graph.conflictBehavior'), 'fail');
      if (s.file) return reply(409, { error: { code: 'nameAlreadyExists' } });
      s.file = { id: 'item1', text: options.body, eTag: `"{E},${++s.n}"` };
      return reply(201, { id: 'item1', eTag: s.file.eTag });
    }
    if (path === '/v1.0/me/drive/items/item1/content' && s.file) {
      if (method === 'GET') return reply(200, s.file.text);
      if (options.headers['If-Match'] !== s.file.eTag) return reply(412, { error: { code: 'preconditionFailed' } });
      s.file.text = options.body;
      s.file.eTag = `"{E},${++s.n}"`;
      return reply(200, { eTag: s.file.eTag });
    }
    if (path === '/v1.0/me') return reply(200, { displayName: 'Ana', mail: null, userPrincipalName: 'ana@outlook.com' });
    if (path === ROOT) return reply(200, { webUrl: 'https://onedrive.live.com/?id=apps' });
    throw new Error(`unexpected ${method} ${url}`);
  };
  return s;
}

test('OneDrive: creates the file only if it does not exist, then writes with If-Match', async () => {
  const box = fakeOneDrive();
  const store = makeStore(box, { provider: 'onedrive' });
  await store.commit(add);
  await store.commit((d) => core.addLink(d, { url: 'https://b.com' }));
  assert.equal(JSON.parse(box.file.text).links.length, 2);
  // The version first, then the content.
  assert.deepEqual(box.calls.slice(-3, -1), ['GET /v1.0/me/drive/special/approot:/links.json', 'GET /v1.0/me/drive/items/item1/content']);
  assert.deepEqual(await store.account(), { name: 'Ana', email: 'ana@outlook.com' });
  assert.equal(await store.folderUrl(), 'https://onedrive.live.com/?id=apps');
});

test('OneDrive: a file created elsewhere first, and a stale eTag, are conflicts that retry', async () => {
  const box = fakeOneDrive();
  const store = makeStore(box, { provider: 'onedrive' });
  let step = 0;
  await store.commit((d) => {
    step++;
    if (step === 1) box.file = { id: 'item1', text: JSON.stringify(emptyData()), eTag: '"{E},0"' }; // created elsewhere
    if (step === 2) box.file.eTag = '"{E},changed"'; // written elsewhere
    return add(d);
  });
  assert.equal(step, 3);
  assert.equal(JSON.parse(box.file.text).links.length, 1);
});

// --- the outbox and the check after writing (§3.2.1) ----------------------------------------

const outboxOf = (store) => JSON.parse(store.storage.getItem('traktrak.outbox') ?? '[]');
const addChange = (url, id = 'x1') => ({ op: 'add', fields: { url, title: 'T', id, addedAt: '2026-12-14T00:00:00Z' } });

// Another browser that read the file before our write writes over it, without our change.
function overwrite(drive, mutate) {
  const [file] = drive.list();
  const stale = JSON.parse(file.text);
  stale.links = stale.links.filter((l) => l.id !== 'x1');
  stale.writes = stale.writes.slice(0, -1);
  mutate?.(stale);
  stale.writes.push('theirs');
  file.text = JSON.stringify(stale);
  file.etag = `"e${++drive.n}"`;
}

test('save keeps the change in the outbox until the check finds it in the file', async () => {
  const drive = fakeDrive();
  const store = driveStore(drive);
  const { result } = await store.save(addChange('https://a.com'));
  assert.equal(result.id, 'x1');
  const [entry] = outboxOf(store);
  assert.deepEqual([entry.state, entry.provider, entry.change.op], ['written', 'google', 'add']);
  assert.ok(driveText(drive).writes.includes(entry.id));

  const early = await store.check();
  assert.equal(early.data, null, 'too soon: nothing read');
  assert.equal(early.next, CHECK_AFTER);
  store.clock.now += CHECK_AFTER;
  const uploads = drive.uploads;
  const done = await store.check();
  assert.deepEqual([done.repaired, done.failed, done.next], [[], [], null]);
  assert.equal(drive.uploads, uploads, 'nothing to write');
  assert.deepEqual(outboxOf(store), []);
});

test('the check saves again a change another browser overwrote, under its own ID', async () => {
  const drive = fakeDrive({ ignoreIfMatch: true });
  const store = driveStore(drive);
  await store.save(addChange('https://a.com'));
  const [{ id }] = outboxOf(store);
  overwrite(drive, (stale) => core.addLink(stale, { url: 'https://theirs.com' }));
  assert.equal(driveText(drive).links.length, 1, 'our link is gone');

  store.clock.now += CHECK_AFTER;
  const { repaired, data } = await store.check();
  assert.equal(repaired.length, 1);
  assert.deepEqual(driveText(drive).links.map((l) => l.url).sort(), ['https://a.com/', 'https://theirs.com/']);
  assert.deepEqual(driveText(drive).writes.slice(-2), ['theirs', id]);
  assert.deepEqual(data, driveText(drive));
  assert.deepEqual(outboxOf(store), []);
  // A second check has nothing left to do.
  assert.equal((await store.check()).data, null);
});

test('the check reports a change that no longer applies, and forgets it', async () => {
  const drive = fakeDrive({ ignoreIfMatch: true });
  const store = driveStore(drive);
  await store.save(addChange('https://a.com'));
  store.clock.now += CHECK_AFTER;
  await store.check();
  await store.save({ op: 'update', id: 'x1', fields: { note: 'mine' } });
  // The other browser deleted the link and wrote over our note.
  const [file] = drive.list();
  const stale = JSON.parse(file.text);
  stale.links = [];
  stale.writes = [...stale.writes.slice(0, -1), 'theirs'];
  file.text = JSON.stringify(stale);
  const uploads = drive.uploads;
  store.clock.now += CHECK_AFTER;
  const { failed, repaired } = await store.check();
  assert.equal(repaired.length, 0);
  assert.match(failed[0].message, /no longer exists/);
  assert.equal(drive.uploads, uploads);
  assert.deepEqual(outboxOf(store), []);
});

test('a failed save leaves nothing in the outbox; a storage failure during the check keeps it', async () => {
  const drive = fakeDrive();
  const store = driveStore(drive);
  await store.save(addChange('https://a.com'));
  await assert.rejects(store.save(addChange('https://a.com/#x', 'x2')), (error) => error instanceof core.DuplicateError && error.inChange);
  assert.equal(outboxOf(store).length, 1);

  const down = createStore({ provider: 'google', getToken: async () => 't' }, {
    fetchFn: async () => { throw new TypeError('Failed to fetch'); },
    storage: store.storage, clock: () => store.clock.now + CHECK_AFTER, cache: new Map(),
  });
  await assert.rejects(down.check(), /could not be reached/);
  assert.equal(outboxOf(store).length, 1);
});

test('a write that never reported back is checked after a while; other providers wait', async () => {
  const drive = fakeDrive({ ignoreIfMatch: true });
  const storage = memoryStorage();
  const clock = { now: 1e12 };
  storage.setItem('traktrak.outbox', JSON.stringify([
    { id: 'p1', provider: 'google', change: addChange('https://a.com'), state: 'pending', at: clock.now },
    { id: 'd1', provider: 'dropbox', change: addChange('https://d.com', 'x2'), state: 'written', at: clock.now },
  ]));
  drive.add({ name: 'links.json', mark: 'list', text: JSON.stringify(emptyData()) });
  const store = driveStore(drive, { storage, clock });
  clock.now += CHECK_AFTER;
  assert.equal((await store.check()).data, null);
  clock.now += 2 * 60_000;
  const { repaired } = await store.check();
  assert.equal(repaired.length, 1);
  assert.deepEqual(driveText(drive).writes, ['p1']);
  assert.deepEqual(outboxOf(store).map((e) => e.id), ['d1']);
});

test('without localStorage, saving still works', async () => {
  const drive = fakeDrive();
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
  const store = driveStore(drive, { storage: broken });
  await store.save(addChange('https://a.com'));
  assert.equal(driveText(drive).links.length, 1);
  assert.equal((await store.check()).data, null);
});
