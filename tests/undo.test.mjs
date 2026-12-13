import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, addLink, mergeCategory, renameCategory, deleteCategory, renameTag } from '../docs/core.js';
import { snapshot, diffTaxonomy, revertTaxonomy, revertArchive } from '../docs/undo.js';

function sample() {
  const data = emptyData();
  addLink(data, { url: 'https://a.test/', category: 'Music', tags: ['song'] });
  addLink(data, { url: 'https://b.test/', category: 'Mind', tags: ['calm', 'song'] });
  addLink(data, { url: 'https://c.test/', category: 'Art', tags: ['draw'] });
  return data;
}

for (const [name, change] of [
  ['merge category', (d) => mergeCategory(d, 'Music', 'Mind')],
  ['rename category', (d) => renameCategory(d, 'Music', 'Sound')],
  ['rename category by case', (d) => renameCategory(d, 'Music', 'MUSIC')],
  ['delete category', (d) => deleteCategory(d, 'Music', 'Art')],
  ['rename tag onto another', (d) => renameTag(d, 'song', 'calm')],
]) {
  test(`undo restores a ${name} exactly`, () => {
    const data = sample();
    const original = structuredClone(data);
    const before = snapshot(data);
    change(data);
    revertTaxonomy(data, diffTaxonomy(before, data));
    assert.deepEqual(data, original);
  });
}

test('undoing a merge leaves links that were filed there before, or moved since', () => {
  const data = sample();
  addLink(data, { url: 'https://d.test/', category: 'Music' });
  const before = snapshot(data);
  mergeCategory(data, 'Music', 'Mind');
  const record = diffTaxonomy(before, data);
  data.links[3].category = 'Art'; // moved after the merge
  assert.equal(revertTaxonomy(data, record), 1);
  assert.deepEqual(data.links.map((l) => l.category), ['Music', 'Mind', 'Art', 'Art']);
});

test('undo refuses when nothing is left as the change made it', () => {
  const data = sample();
  const before = snapshot(data);
  mergeCategory(data, 'Music', 'Mind');
  const record = diffTaxonomy(before, data);
  data.links[0].category = 'Art';
  assert.throws(() => revertTaxonomy(data, record), /Nothing to undo/);
});

test('undoing several archives restores each earlier time', () => {
  const data = sample();
  const [a, b] = data.links;
  a.archivedAt = '2026-02-02T00:00:00Z';
  b.archivedAt = null;
  const items = [{ id: a.id, from: null, to: a.archivedAt }, { id: b.id, from: '2026-01-01T00:00:00Z', to: null }];
  assert.equal(revertArchive(data, items), 2);
  assert.deepEqual([a.archivedAt, b.archivedAt], [null, '2026-01-01T00:00:00Z']);
  assert.throws(() => revertArchive(data, items), /Nothing to undo/);
});
