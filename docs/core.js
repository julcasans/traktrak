// Pure data logic (spec §4). No DOM, no network.
// Every mutation takes a data object, changes it in place, and throws on invalid input.

import { tr } from './i18n.js';

export const INBOX = 'Inbox';
// Files always say "Inbox", in every language; this is the name to show.
export const categoryLabel = (name) => (name === INBOX ? tr('Inbox') : name);

const TRACKING = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid', 'twclid', 'ttclid',
  'mc_cid', 'mc_eid', 'igshid', 'igsh', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id',
  'oly_anon_id', 'oly_enc_id', '_ga', '_gl',
]);
// "si" is a share tracker only on these sites; elsewhere it may mean something.
const SI_HOSTS = /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/;

const paramName = (pair) => {
  const raw = pair.split('=')[0];
  try { return decodeURIComponent(raw).toLowerCase(); } catch { return raw.toLowerCase(); }
};

// Returns the normalized URL, or null if it is not an http(s) URL.
export function normalizeUrl(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  // Filter the raw query so the encoding of the kept parameters never changes.
  const query = url.search.slice(1).split('&').filter((pair) => {
    if (!pair) return false;
    const name = paramName(pair);
    return !(name.startsWith('utm_') || TRACKING.has(name) || (name === 'si' && SI_HOSTS.test(url.hostname)));
  }).join('&');

  // Keep fragments that look like app routes or state; drop plain anchors and text fragments.
  const fragment = url.hash.slice(1).split(':~:')[0];
  const keep = fragment.startsWith('!') || fragment.includes('/') || fragment.includes('=');

  url.search = '';
  url.hash = '';
  return url.href + (query ? `?${query}` : '') + (keep ? `#${fragment}` : '');
}

export const emptyData = () => ({ version: 1, categories: [INBOX], links: [] });

// Rejects anything unexpected, so a bad file is never overwritten.
export function validateData(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.categories) || !Array.isArray(data.links)) {
    throw new Error(tr('links.json is not a version 1 reading list.'));
  }
  if (!data.categories.includes(INBOX)) data.categories.unshift(INBOX);
  for (const link of data.links) {
    link.tags ??= [];
    link.note ??= '';
    link.archivedAt ??= null;
    if (!data.categories.includes(link.category)) data.categories.push(link.category);
  }
  return data;
}

const fold = (s) => s.toLocaleLowerCase();
const clean = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
export const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
export const newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);

export const allTags = (data) => {
  const seen = new Map();
  for (const link of data.links) for (const tag of link.tags) if (!seen.has(fold(tag))) seen.set(fold(tag), tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
};

// Trims, de-duplicates ignoring case, and reuses the spelling of existing tags.
export function cleanTags(tags, known = []) {
  const spelling = new Map(known.map((t) => [fold(t), t]));
  const out = new Map();
  for (const tag of tags ?? []) {
    const t = clean(tag);
    if (t && !out.has(fold(t))) out.set(fold(t), spelling.get(fold(t)) ?? t);
  }
  return [...out.values()];
}

// The translated name of Inbox finds it too, unless a category really has that name.
export const findCategory = (data, name) => data.categories.find((c) => fold(c) === fold(clean(name)))
  ?? (fold(clean(name)) === fold(tr('Inbox')) ? data.categories.find((c) => c === INBOX) : undefined);

function ensureCategory(data, name) {
  const wanted = clean(name) || INBOX;
  const existing = findCategory(data, wanted);
  if (existing) return existing;
  data.categories.push(wanted);
  return wanted;
}

function requireCategory(data, name) {
  const found = data.categories.includes(name) ? name : findCategory(data, name);
  if (!found) throw new Error(tr('Category “{name}” no longer exists.', { name }));
  return found;
}

export function findDuplicate(data, url) {
  const key = normalizeUrl(url);
  return key ? data.links.find((l) => normalizeUrl(l.url) === key) : undefined;
}

function requireLink(data, id) {
  const link = data.links.find((l) => l.id === id);
  if (!link) throw new Error(tr('That link no longer exists. It may have been deleted elsewhere.'));
  return link;
}

export class DuplicateError extends Error {
  constructor(link) {
    super(tr('Already saved in {category}.', { category: categoryLabel(link.category) }));
    this.name = 'DuplicateError';
    this.link = link;
  }
}

// `id` and `addedAt` may be given, so a saved change can be applied again with the same result.
function buildLink(data, url, { id, addedAt, title, category, tags, note }) {
  return {
    id: id ?? newId(),
    url,
    title: clean(title) || url,
    category: ensureCategory(data, category),
    tags: cleanTags(tags, allTags(data)),
    note: String(note ?? '').trim(),
    addedAt: addedAt ?? now(),
    archivedAt: null,
  };
}

export function addLink(data, fields) {
  const url = normalizeUrl(fields.url);
  if (!url) throw new Error(tr('Only http and https addresses can be saved.'));
  const duplicate = findDuplicate(data, url);
  if (duplicate) throw new DuplicateError(duplicate);
  const link = buildLink(data, url, fields);
  data.links.push(link);
  return link;
}

// Changes only the fields that are given.
export function updateLink(data, id, { title, category, tags, note }) {
  const link = requireLink(data, id);
  if (title !== undefined) link.title = clean(title) || link.url;
  if (category !== undefined) link.category = ensureCategory(data, category);
  if (tags !== undefined) link.tags = cleanTags(tags, allTags(data));
  if (note !== undefined) link.note = String(note).trim();
  return link;
}

// `at` is the archive time to set, or null to move the link back.
export function setArchived(data, id, archived, at = archived ? now() : null) {
  const link = requireLink(data, id);
  link.archivedAt = archived ? at : null;
  return link;
}

export function deleteLink(data, id) {
  const link = requireLink(data, id);
  data.links.splice(data.links.indexOf(link), 1);
  return link;
}

// Bulk import (spec §8.2). Duplicates are skipped; non-web pages are ignored.
// `listed` holds the keys of every item that is now in the list (saved or duplicate).
// An item may carry `id` and `addedAt`, so a saved import can be applied again with the same result.
export function importItems(data, items, extraTags = []) {
  const known = new Set(data.links.map((l) => normalizeUrl(l.url)));
  let saved = 0;
  let skipped = 0;
  let ignored = 0;
  const listed = [];
  for (const item of items) {
    const url = normalizeUrl(item.url);
    if (!url) { ignored++; continue; }
    listed.push(item.key);
    if (known.has(url)) { skipped++; continue; }
    known.add(url);
    data.links.push(buildLink(data, url, { id: item.id, addedAt: item.addedAt, title: item.title, category: item.category, tags: extraTags }));
    saved++;
  }
  return { saved, skipped, ignored, listed };
}

// Import of a whole list (user-storage-spec.md §10): adds the links and categories of `incoming`
// that are not here yet, keeping their dates, tags and notes. Links already saved (same URL) are
// left as they are here, so importing the same file twice changes nothing.
export function mergeData(data, incoming) {
  const source = validateData(structuredClone(incoming));
  const ids = new Set(data.links.map((l) => l.id));
  let added = 0;
  let skipped = 0;
  for (const name of source.categories) ensureCategory(data, name);
  for (const link of source.links) {
    const url = normalizeUrl(link.url);
    if (!url || findDuplicate(data, url)) { skipped++; continue; }
    const copy = buildLink(data, url, { ...link, id: ids.has(link.id) ? undefined : link.id });
    copy.archivedAt = link.archivedAt ?? null;
    ids.add(copy.id);
    data.links.push(copy);
    added++;
  }
  return { added, skipped };
}

export function createCategory(data, name) {
  const wanted = clean(name);
  if (!wanted) throw new Error(tr('Enter a category name.'));
  if (findCategory(data, wanted)) throw new Error(tr('Category “{name}” already exists.', { name: wanted }));
  data.categories.push(wanted);
  return wanted;
}

const moveLinks = (data, from, to) => {
  for (const link of data.links) if (link.category === from) link.category = to;
};

export function renameCategory(data, from, to) {
  const source = requireCategory(data, from);
  const wanted = clean(to);
  if (source === INBOX) throw new Error(tr('Inbox cannot be renamed.'));
  if (!wanted) throw new Error(tr('Enter a category name.'));
  const clash = findCategory(data, wanted);
  if (clash && clash !== source) throw new Error(tr('“{name}” already exists. Use merge instead.', { name: categoryLabel(clash) }));
  data.categories[data.categories.indexOf(source)] = wanted;
  moveLinks(data, source, wanted);
}

// Moves the links of `from` into `into`, then removes `from`.
export function mergeCategory(data, from, into) {
  const source = requireCategory(data, from);
  const target = requireCategory(data, into);
  if (source === INBOX) throw new Error(tr('Inbox cannot be merged away or deleted.'));
  if (source === target) throw new Error(tr('Choose two different categories.'));
  moveLinks(data, source, target);
  data.categories.splice(data.categories.indexOf(source), 1);
}

export function deleteCategory(data, name, moveTo) {
  const source = requireCategory(data, name);
  if (source === INBOX) throw new Error(tr('Inbox cannot be merged away or deleted.'));
  if (data.links.some((l) => l.category === source)) {
    if (!moveTo) throw new Error(tr('“{name}” is not empty. Choose where to move its links.', { name: source }));
    mergeCategory(data, source, moveTo);
  } else {
    data.categories.splice(data.categories.indexOf(source), 1);
  }
}

// Renaming onto an existing tag merges the two.
export function renameTag(data, from, to) {
  const wanted = clean(to);
  if (!wanted) throw new Error(tr('Enter a tag name.'));
  let changed = 0;
  for (const link of data.links) {
    if (!link.tags.some((t) => fold(t) === fold(from))) continue;
    link.tags = cleanTags(link.tags.map((t) => (fold(t) === fold(from) || fold(t) === fold(wanted) ? wanted : t)));
    changed++;
  }
  if (!changed) throw new Error(tr('No link has the tag “{tag}”.', { tag: from }));
  // Keep one spelling everywhere.
  for (const link of data.links) link.tags = link.tags.map((t) => (fold(t) === fold(wanted) ? wanted : t));
}

export function matches(link, { query = '', category = '', tags = [] }) {
  if (category && link.category !== category) return false;
  if (!tags.every((t) => link.tags.includes(t))) return false;
  const text = fold([link.title, link.url, link.note, ...link.tags].join('\n'));
  return fold(query).split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}
