// Changes as data (user-storage-spec.md §3.2.1, §14). Every change the page makes is a plain
// description, { op, ...args }, that survives JSON and localStorage, so the outbox can apply it
// again after a reload if another browser overwrote it. Pure logic, no DOM, no network.
//
// Applying a description twice gives the same list as applying it once. `repair` marks a second
// application: a change whose effect is already there then changes nothing instead of failing.
import {
  DuplicateError, addLink, updateLink, setArchived, deleteLink, mergeData, importItems,
  createCategory, renameCategory, mergeCategory, deleteCategory, renameTag, findCategory,
} from './core.js';
import { snapshot, diffTaxonomy, revertTaxonomy, revertArchive, NothingToUndoError } from './undo.js';
import { tr } from './i18n.js';

// Category and tag changes return what they did, so the page can offer to undo it.
// `already(data, change)` says whether the list already shows the change's effect.
const nothing = () => ({ links: [], removed: [], added: [] });
const taxonomy = (mutate, already) => (data, change, repair) => {
  if (repair && already(data, change)) return nothing();
  const before = snapshot(data);
  mutate(data, change);
  return diffTaxonomy(before, data);
};
const fold = (s) => String(s).toLocaleLowerCase();
const hasTag = (data, tag) => data.links.some((l) => l.tags.some((t) => fold(t) === fold(tag)));

const OPS = {
  // fields: { url, title, category, tags, note, id, addedAt }
  add: (data, { fields }, repair) => {
    try {
      return addLink(data, fields);
    } catch (error) {
      if (repair && error instanceof DuplicateError) return error.link;
      throw error;
    }
  },
  update: (data, { id, fields }) => updateLink(data, id, fields),
  // `at` is the archive time, or null to move the link back. The result is what undo needs.
  archive: (data, { id, at }) => {
    const from = data.links.find((l) => l.id === id)?.archivedAt ?? null;
    const link = setArchived(data, id, at !== null, at);
    return { from, to: link.archivedAt };
  },
  delete: (data, { id }, repair) => {
    if (repair && !data.links.some((l) => l.id === id)) return null;
    return deleteLink(data, id);
  },
  merge: (data, { list }) => mergeData(data, list),
  // Tabs from the extension (user-storage-spec.md §7). items: [{ key, url, title, category, id, addedAt }].
  // A second application finds every URL already saved and changes nothing.
  import: (data, { items, tags }) => importItems(data, items, tags),
  createCategory: (data, { name }, repair) => {
    if (repair && findCategory(data, name)) return null;
    return createCategory(data, name);
  },
  renameCategory: taxonomy(
    (data, { from, to }) => renameCategory(data, from, to),
    (data, { from, to }) => !findCategory(data, from) && Boolean(findCategory(data, to)),
  ),
  mergeCategory: taxonomy(
    (data, { from, into }) => mergeCategory(data, from, into),
    (data, { from, into }) => !findCategory(data, from) && Boolean(findCategory(data, into)),
  ),
  deleteCategory: taxonomy(
    (data, { name, moveTo }) => deleteCategory(data, name, moveTo),
    (data, { name }) => !findCategory(data, name),
  ),
  renameTag: taxonomy(
    (data, { from, to }) => renameTag(data, from, to),
    (data, { from }) => !hasTag(data, from),
  ),
  mergeTag: taxonomy((data, { from, into }) => {
    if (from === into) throw new Error(tr('Choose two different tags.'));
    renameTag(data, from, into);
  }, (data, { from }) => !hasTag(data, from)),
  // Undo. Both only restore values that still hold what the change left.
  revertArchive: (data, { items }, repair) => tolerate(repair, () => revertArchive(data, items)),
  revertTaxonomy: (data, { record }, repair) => tolerate(repair, () => revertTaxonomy(data, record)),
};

// "Nothing to undo" on a second application means the first one is already there.
function tolerate(repair, run) {
  try {
    return run();
  } catch (error) {
    if (repair && error instanceof NothingToUndoError) return 0;
    throw error;
  }
}

// Mutates `data`; returns what the operation returns. Throws if the change does not apply.
export function applyChange(data, change, { repair = false } = {}) {
  const op = Object.hasOwn(OPS, change?.op) ? OPS[change.op] : null;
  if (!op) throw new Error(`Unknown change: ${change?.op}`);
  return op(data, change, repair);
}
