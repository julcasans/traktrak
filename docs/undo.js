// Reversing a change. Pure logic, no DOM.
// Only values that still hold what the change left are restored, so an undo
// never overwrites a newer edit made here or in another browser.

import { tr } from './i18n.js';

// The change is already undone, or the links have newer values.
export class NothingToUndoError extends Error {
  constructor() {
    super(tr('Nothing to undo: those links have changed since.'));
    this.name = 'NothingToUndoError';
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shape = (link) => ({ category: link.category, tags: [...link.tags] });

export const snapshot = (data) => ({
  categories: [...data.categories],
  links: new Map(data.links.map((l) => [l.id, shape(l)])),
});

// What a rename, merge or delete of categories or tags did to `before`.
export function diffTaxonomy(before, data) {
  return {
    links: data.links.flatMap((link) => {
      const from = before.links.get(link.id);
      const to = shape(link);
      return from && !same(from, to) ? [{ id: link.id, from, to }] : [];
    }),
    removed: before.categories.flatMap((name, index) => (data.categories.includes(name) ? [] : [{ name, index }])),
    added: data.categories.filter((name) => !before.categories.includes(name)),
  };
}

export function revertTaxonomy(data, record) {
  const byId = new Map(data.links.map((l) => [l.id, l]));
  let restored = 0;
  for (const { id, from, to } of record.links) {
    const link = byId.get(id);
    if (!link) continue;
    let changed = false;
    for (const key of ['category', 'tags']) {
      if (!same(from[key], to[key]) && same(link[key], to[key])) {
        link[key] = structuredClone(from[key]);
        changed = true;
      }
    }
    if (changed) restored++;
  }
  if (record.links.length && !restored) throw new NothingToUndoError();
  // Remove first, so a renamed category goes back to its old place (and colour).
  for (const name of record.added) {
    if (!data.links.some((l) => l.category === name)) {
      const at = data.categories.indexOf(name);
      if (at >= 0) data.categories.splice(at, 1);
    }
  }
  for (const { name, index } of record.removed) {
    if (!data.categories.includes(name)) data.categories.splice(index, 0, name);
  }
  return restored;
}

// Puts back the exact archive times. Each item is {id, from, to} of `archivedAt`.
export function revertArchive(data, items) {
  let restored = 0;
  for (const { id, from, to } of [...items].reverse()) {
    const link = data.links.find((l) => l.id === id);
    if (!link || link.archivedAt !== to) continue;
    link.archivedAt = from;
    restored++;
  }
  if (!restored) throw new NothingToUndoError();
  return restored;
}
