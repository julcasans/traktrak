import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../docs/core.js';
import { createStore, MAX_ATTEMPTS, WRITE_LOG } from '../docs/store.js';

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

const makeStore = (box, { tokens = ['t'] } = {}) => {
  const given = [];
  const store = createStore({
    provider: 'dropbox',
    getToken: async ({ force }) => { given.push(force); return force ? tokens.at(-1) : tokens[0]; },
  }, { fetchFn: box.fetch, wait: async () => {} });
  return Object.assign(store, { given });
};
const add = (data) => ({ message: 'add', result: core.addLink(data, { url: 'https://a.com', title: 'é 漢 🚀' }) });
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

test('commit writes nothing without a message, and never overwrites a bad file', async () => {
  const box = fakeDropbox({ text: JSON.stringify(emptyData()) });
  await makeStore(box).commit(() => ({ message: null }));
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
