import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../docs/core.js';
import { applyChange } from '../docs/changes.js';

function sample() {
  const data = core.emptyData();
  core.addLink(data, { url: 'https://a.com', title: 'A', category: 'Web', tags: ['css', 'js'], id: 'a1', addedAt: '2026-01-01T00:00:00Z' });
  core.addLink(data, { url: 'https://b.com', title: 'B', category: 'Read', tags: ['js'], id: 'b1', addedAt: '2026-01-02T00:00:00Z' });
  core.createCategory(data, 'Empty');
  return data;
}

// Every change the page makes, as the page describes it.
const CHANGES = [
  { op: 'add', fields: { url: 'https://c.com/?utm_source=x', title: 'C', category: 'New', tags: ['JS'], note: 'n', id: 'c1', addedAt: '2026-02-01T00:00:00Z' } },
  { op: 'update', id: 'a1', fields: { title: 'A2', category: 'Read', tags: ['x'], note: 'hello' } },
  { op: 'archive', id: 'a1', at: '2026-03-01T00:00:00Z' },
  { op: 'archive', id: 'a1', at: null },
  { op: 'delete', id: 'b1' },
  { op: 'createCategory', name: 'Later' },
  { op: 'renameCategory', from: 'Web', to: 'Internet' },
  { op: 'mergeCategory', from: 'Web', into: 'Read' },
  { op: 'deleteCategory', name: 'Web', moveTo: 'Inbox' },
  { op: 'deleteCategory', name: 'Empty' },
  { op: 'renameTag', from: 'js', to: 'JavaScript' },
  { op: 'mergeTag', from: 'css', into: 'js' },
  { op: 'import', tags: ['later'], items: [
    { key: 1, url: 'https://a.com', title: 'A again', category: 'Work', id: 'i1', addedAt: '2026-04-01T00:00:00Z' },
    { key: 2, url: 'https://d.com', title: 'D', category: 'Work', id: 'i2', addedAt: '2026-04-01T00:00:00Z' },
    { key: 3, url: 'chrome://newtab', title: 'New tab', category: 'Inbox', id: 'i3', addedAt: '2026-04-01T00:00:00Z' },
  ] },
  { op: 'merge', list: { version: 1, categories: ['Inbox', 'Imported'], links: [{ id: 'z1', url: 'https://z.com', title: 'Z', category: 'Imported', tags: [], note: '', addedAt: '2025-01-01T00:00:00Z', archivedAt: null }] } },
];

test('every change is plain data, and applying it again changes nothing', () => {
  for (const change of CHANGES) {
    const stored = JSON.parse(JSON.stringify(change));
    assert.deepEqual(stored, change, change.op);
    const once = sample();
    applyChange(once, stored);
    const twice = structuredClone(once);
    applyChange(twice, stored, { repair: true });
    assert.deepEqual(twice, once, `${change.op} applied twice`);
  }
});

test('the same description gives the same list in any browser', () => {
  for (const change of CHANGES) {
    const here = sample();
    const there = sample();
    applyChange(here, change);
    applyChange(there, structuredClone(change));
    assert.deepEqual(here, there, change.op);
  }
});

test('archive returns what undo needs; category and tag changes return their record', () => {
  const data = sample();
  assert.deepEqual(applyChange(data, { op: 'archive', id: 'a1', at: '2026-03-01T00:00:00Z' }), { from: null, to: '2026-03-01T00:00:00Z' });
  const record = applyChange(data, { op: 'renameCategory', from: 'Web', to: 'Internet' });
  assert.deepEqual(record.links.map((l) => l.id), ['a1']);
  applyChange(data, { op: 'revertTaxonomy', record });
  assert.equal(data.links[0].category, 'Web');
  applyChange(data, { op: 'revertArchive', items: [{ id: 'a1', from: null, to: '2026-03-01T00:00:00Z' }] });
  assert.equal(data.links[0].archivedAt, null);
});

test('the first application still reports mistakes', () => {
  const data = sample();
  assert.throws(() => applyChange(data, { op: 'add', fields: { url: 'https://a.com/#top' } }), core.DuplicateError);
  assert.throws(() => applyChange(data, { op: 'delete', id: 'gone' }), /no longer exists/);
  assert.throws(() => applyChange(data, { op: 'createCategory', name: 'web' }), /already exists/);
  assert.throws(() => applyChange(data, { op: 'mergeTag', from: 'js', into: 'js' }), /two different tags/);
  assert.throws(() => applyChange(data, { op: 'toString' }), /Unknown change/);
});

test('a repair reports a change whose link was deleted elsewhere', () => {
  const data = sample();
  applyChange(data, { op: 'delete', id: 'a1' });
  for (const change of [{ op: 'update', id: 'a1', fields: { note: 'x' } }, { op: 'archive', id: 'a1', at: null }]) {
    assert.throws(() => applyChange(data, change, { repair: true }), /no longer exists/);
  }
});

test('mergeData adds new links with their dates, skips saved ones, and keeps IDs unique', () => {
  const data = sample();
  const incoming = {
    version: 1,
    categories: ['Inbox', 'Old'],
    writes: ['w1'],
    links: [
      { id: 'a1', url: 'https://new.com', title: 'New', category: 'Old', tags: ['JS'], note: 'kept', addedAt: '2024-05-05T00:00:00Z', archivedAt: '2024-06-06T00:00:00Z' },
      { id: 'q1', url: 'https://a.com/?utm_medium=z', title: 'Dup', category: 'Inbox', tags: [], note: '', addedAt: '2024-05-05T00:00:00Z', archivedAt: null },
      { id: 'q2', url: 'javascript:alert(1)', title: 'Bad', category: 'Inbox' },
    ],
  };
  assert.deepEqual(core.mergeData(data, incoming), { added: 1, skipped: 2 });
  const added = data.links.at(-1);
  assert.notEqual(added.id, 'a1');
  assert.deepEqual([added.title, added.category, added.tags, added.note, added.addedAt, added.archivedAt],
    ['New', 'Old', ['js'], 'kept', '2024-05-05T00:00:00Z', '2024-06-06T00:00:00Z']);
  assert.equal(data.writes, undefined);
  assert.equal(incoming.links[0].id, 'a1', 'the imported file is not changed');
  assert.throws(() => core.mergeData(data, { version: 2 }), /version 1/);
});

test('import saves new tabs once, under their group, and reports what is in the list', () => {
  const data = sample();
  const change = CHANGES.find((c) => c.op === 'import');
  assert.deepEqual(applyChange(data, change), { saved: 1, skipped: 1, ignored: 1, listed: [1, 2] });
  const d = data.links.find((l) => l.url === 'https://d.com/');
  assert.deepEqual([d.id, d.category, d.tags, d.addedAt], ['i2', 'Work', ['later'], '2026-04-01T00:00:00Z']);
  assert.deepEqual(applyChange(data, change, { repair: true }), { saved: 0, skipped: 2, ignored: 1, listed: [1, 2] });
});
