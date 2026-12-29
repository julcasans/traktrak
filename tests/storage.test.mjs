// What TrakTrak asks of the package in docs/ownfile/ (which has its own tests): above all, that the
// lists, cookies and connections its users already have keep working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { OPTIONS } from '../docs/storage.js';
import { createClient } from '../docs/ownfile/index.js';
import { emptyData, addLink, DuplicateError } from '../docs/core.js';
import { setLanguage } from '../docs/i18n.js';
import es from '../docs/es.js';

const root = new URL('../', import.meta.url);
const memory = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};
const add = (url, id) => ({ op: 'add', fields: { url, title: 'T', id, addedAt: '2026-12-14T00:00:00Z' } });

// Dropbox and the broker, in memory. The browser is one that connected before the package existed.
function browser({ text = null } = {}) {
  const box = { text, rev: 1, calls: [], uploads: 0 };
  box.storage = memory({ 'traktrak.connection': '{"provider":"dropbox","at":1}' });
  box.session = memory();
  let clock = 1e12;
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  box.client = createClient(OPTIONS, {
    storage: box.storage,
    session: box.session,
    clock: () => clock,
    wait: async (ms) => { clock += ms; },
    fetchFn: async (url, { headers, body } = {}) => {
      box.calls.push(url);
      if (url === '/auth/dropbox/token') return json(200, { access_token: 't', expires_in: 3600 });
      if (box.status) return json(box.status, {});
      const { path, mode } = JSON.parse(headers['Dropbox-API-Arg']);
      assert.equal(path, '/links.json');
      if (url.endsWith('/download')) {
        return box.text === null ? json(409, { error_summary: 'path/not_found/' })
          : new Response(box.text, { headers: { 'Dropbox-API-Result': JSON.stringify({ rev: `r${box.rev}` }) } });
      }
      if (box.busy || mode.update !== (box.text === null ? undefined : `r${box.rev}`)) return json(409, { error_summary: 'path/conflict/' });
      box.text = body;
      box.rev++;
      box.uploads++;
      return json(200, {});
    },
  });
  return box;
}

test('the names that the users\' browsers and storage depend on have not changed', () => {
  assert.deepEqual([OPTIONS.appId, OPTIONS.folder, OPTIONS.file, OPTIONS.driveFileMark], ['traktrak', 'TrakTrak', 'links.json', 'list']);
});

test('a browser that was connected before stays connected, and finds its list', async () => {
  const list = emptyData();
  addLink(list, { url: 'https://a.com', id: 'a' });
  const { client, session, storage } = browser({ text: JSON.stringify({ ...list, writes: ['w1'] }) });
  assert.equal(client.name, 'Dropbox');
  const { data } = await client.save(add('https://b.com', 'b'));
  assert.deepEqual(data.links.map((l) => l.id).sort(), ['a', 'b']);
  assert.equal(data.writes[0], 'w1');
  assert.deepEqual([...session.map.keys()], ['traktrak.token.dropbox']);
  assert.deepEqual([...storage.map.keys()].sort(), ['traktrak.connection', 'traktrak.outbox']);
});

test('a change that another browser overwrote is saved again, with TrakTrak\'s own changes', async () => {
  const box = browser();
  await box.client.save(add('https://mine.com', 'mine'));
  const theirs = emptyData();
  addLink(theirs, { url: 'https://theirs.com', id: 'theirs' });
  box.text = JSON.stringify({ ...theirs, writes: ['w'] });
  const { repaired } = await box.client.confirm();
  assert.equal(repaired.length, 1);
  assert.deepEqual(JSON.parse(box.text).links.map((l) => l.id).sort(), ['mine', 'theirs']);
});

test('a duplicate reaches the form as such, and a file that is not a list is never overwritten', async () => {
  const box = browser();
  await box.client.save(add('https://a.com', 'a'));
  await assert.rejects(box.client.save(add('https://a.com', 'b')), DuplicateError);
  for (const text of ['{ not json', '{"version":2}']) {
    const bad = browser({ text });
    await assert.rejects(bad.client.save(add('https://a.com', 'a')), /not valid JSON|version 1/);
    assert.equal(bad.uploads, 0);
  }
});

test('the messages of the storage name TrakTrak\'s Settings and speak the page\'s language', async (t) => {
  t.after(() => setLanguage('en'));
  const refused = browser();
  refused.status = 401;
  await assert.rejects(refused.client.load(), /Disconnect and connect again in Settings/);
  const changing = browser({ text: JSON.stringify(emptyData()) });
  changing.busy = true;
  await assert.rejects(changing.client.save(add('https://a.com', 'a')), /the list kept changing \(5 attempts\)/);
  setLanguage('es', es);
  await assert.rejects(refused.client.load(), /vuelve a conectar en Ajustes/);
  refused.status = 507;
  await assert.rejects(refused.client.load(), /Tu Dropbox está lleno/);
});

test('the copy of the package is as published: nobody edited it here', async () => {
  const { files } = JSON.parse(await readFile(new URL('vendor/ownfile/version.json', root), 'utf8'));
  for (const [path, hash] of Object.entries(files)) {
    assert.equal(createHash('sha256').update(await readFile(new URL(path, root))).digest('hex'), hash, `${path}: change the package, then run scripts/update-ownfile.mjs`);
  }
  const copied = (await readdir(new URL('docs/ownfile/', root), { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
  assert.equal(copied.length, Object.keys(files).filter((path) => path.startsWith('docs/')).length);
});
