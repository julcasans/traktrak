import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../docs/core.js';
import { createStore, MAX_ATTEMPTS } from '../docs/store.js';

const { normalizeUrl: n, emptyData } = core;

test('normalizeUrl strips trackers and plain anchors', () => {
  assert.equal(n('https://Example.com:443/a?utm_source=x&id=1&fbclid=2&gclid=3#section'), 'https://example.com/a?id=1');
  assert.equal(n('https://example.com/a?q=a%20b+c'), 'https://example.com/a?q=a%20b+c');
  assert.equal(n('https://example.com/#:~:text=hi'), 'https://example.com/');
  assert.equal(n('https://youtu.be/x?si=abc'), 'https://youtu.be/x');
  assert.equal(n('https://example.com/?si=abc'), 'https://example.com/?si=abc');
});

test('normalizeUrl keeps route fragments and rejects non-web URLs', () => {
  assert.equal(n('https://example.com/#/post/1'), 'https://example.com/#/post/1');
  assert.equal(n('https://example.com/#!home'), 'https://example.com/#!home');
  for (const bad of ['javascript:alert(1)', 'chrome://tabs', 'file:///etc/hosts', 'nonsense']) assert.equal(n(bad), null);
});

test('addLink reuses category and tag spelling and detects duplicates', () => {
  const data = emptyData();
  core.addLink(data, { url: 'https://a.com', title: 'A', category: 'Web Dev', tags: ['CSS'] });
  const b = core.addLink(data, { url: 'https://b.com', category: 'web dev', tags: ['css', 'Css'] });
  assert.deepEqual([b.category, b.tags, b.title], ['Web Dev', ['CSS'], 'https://b.com/']);
  assert.throws(() => core.addLink(data, { url: 'https://a.com/?utm_medium=z#top' }), core.DuplicateError);
});

test('importItems skips duplicates and ignores non-web tabs', () => {
  const data = emptyData();
  core.addLink(data, { url: 'https://a.com' });
  const out = core.importItems(data, [
    { key: 1, url: 'https://a.com', category: 'X' },
    { key: 2, url: 'https://b.com', category: 'X' },
    { key: 3, url: 'https://b.com#x', category: 'Inbox' },
    { key: 4, url: 'chrome://newtab', category: 'Empty' },
  ], ['batch']);
  assert.deepEqual(out, { saved: 1, skipped: 2, ignored: 1, listed: [1, 2, 3] });
  assert.deepEqual(data.categories, ['Inbox', 'X']);
});

test('category rename, merge and delete', () => {
  const data = emptyData();
  core.addLink(data, { url: 'https://a.com', category: 'ai' });
  core.createCategory(data, 'Web');
  core.renameCategory(data, 'ai', 'AI');
  assert.equal(data.links[0].category, 'AI');
  assert.throws(() => core.renameCategory(data, 'AI', 'web'), /merge/);
  assert.throws(() => core.deleteCategory(data, 'AI'), /not empty/);
  core.deleteCategory(data, 'AI', 'Web');
  assert.equal(data.links[0].category, 'Web');
  assert.deepEqual(data.categories, ['Inbox', 'Web']);
  assert.throws(() => core.deleteCategory(data, 'Inbox'));
  assert.throws(() => core.mergeCategory(data, 'Web', 'Web'));
});

test('tag rename onto an existing tag merges', () => {
  const data = emptyData();
  core.addLink(data, { url: 'https://a.com', tags: ['js', 'javascript'] });
  core.addLink(data, { url: 'https://b.com', tags: ['js'] });
  core.renameTag(data, 'js', 'JavaScript');
  assert.deepEqual(data.links.map((l) => l.tags), [['JavaScript'], ['JavaScript']]);
});

test('search covers title, url, note and tags; filters combine', () => {
  const link = { title: 'Grid guide', url: 'https://x.com/p', note: 'weekend', tags: ['css', 'layout'], category: 'Web' };
  for (const query of ['grid', 'x.com', 'WEEKEND', 'layout grid']) assert.ok(core.matches(link, { query }));
  assert.ok(core.matches(link, { category: 'Web', tags: ['css', 'layout'] }));
  assert.ok(!core.matches(link, { category: 'Web', tags: ['js'] }));
});

// A tiny in-memory GitHub.
function fakeGitHub({ conflicts = 0, data = emptyData() } = {}) {
  const state = { text: JSON.stringify(data), sha: 1, puts: [], left: conflicts };
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  state.fetch = async (url, options) => {
    assert.equal(options.cache, 'no-store');
    if (options.method !== 'PUT') {
      return reply(200, { sha: String(state.sha), encoding: 'base64', content: Buffer.from(state.text).toString('base64') });
    }
    const body = JSON.parse(options.body);
    if (state.left-- > 0) { state.sha++; return reply(409, {}); }
    assert.equal(body.sha, String(state.sha));
    state.puts.push(body.message);
    state.text = Buffer.from(body.content, 'base64').toString();
    state.sha++;
    return reply(200, {});
  };
  return state;
}
const makeStore = (gh) => createStore({ owner: 'o', repo: 'r', token: 't' }, { fetchFn: gh.fetch, wait: async () => {} });
const add = (data) => ({ message: 'add: é 漢', result: core.addLink(data, { url: 'https://a.com', title: 'é 漢 🚀' }) });

test('commit retries after a conflict, writes once, and keeps UTF-8', async () => {
  const gh = fakeGitHub({ conflicts: 2 });
  const store = makeStore(gh);
  await store.commit(add);
  assert.deepEqual(gh.puts, ['add: é 漢']);
  assert.equal((await store.load()).data.links[0].title, 'é 漢 🚀');
});

test('commit gives up after the retry limit', async () => {
  const gh = fakeGitHub({ conflicts: MAX_ATTEMPTS });
  await assert.rejects(makeStore(gh).commit(add), /kept changing/);
  assert.equal(gh.puts.length, 0);
});

test('commit writes nothing without a message, and never overwrites a bad file', async () => {
  const gh = fakeGitHub();
  await makeStore(gh).commit(() => ({ message: null }));
  assert.equal(gh.puts.length, 0);
  const bad = fakeGitHub({ data: { version: 2 } });
  await assert.rejects(makeStore(bad).commit(add), /version 1/);
  assert.equal(bad.puts.length, 0);
});

test('extension copies match docs/ (run scripts/sync-shared.sh)', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const f of ['core.js', 'store.js', 'ui.js', 'base.css']) {
    assert.equal(read(`../extension/shared/${f}`), read(`../docs/${f}`), f);
  }
});
