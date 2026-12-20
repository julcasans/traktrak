import { chooseLanguage, dateLocale } from './locale.js';
import { tr, trn } from './i18n.js';
import { INBOX, categoryLabel, allTags, matches, normalizeUrl, now } from './core.js';
import { applyChange } from './changes.js';
import { connectedStore, CHECK_AFTER } from './store.js';
import { onConnectionChange } from './auth.js';
import { h, field, options, categoryOptions, sortedCategories, categoryPicker, tagInput, status, say, mountSettings, connectChoices, DONATE_URL } from './ui.js';
import { morphCategory, morphList } from './motion.js';
import { parseRoute, routeHash, pickCategory, countByCategory, narrowingTags, displayTitle, categoryHue, countByTag, tagHue, matchesTags } from './view.js';

const $ = (id) => document.getElementById(id);
// Search covers every category; `within` narrows its results to one.
const filters = { query: '', tags: [], within: '' };
const LAST_CATEGORY = 'pages-to-read-later.category';
let current = ''; // the category being browsed
let shownCategory = ''; // the one on screen, also among search results
let shownArchive = false;
const undoable = []; // saved changes that can be reversed, oldest first
let batch = []; // the archive changes the message currently offers to undo
let undoing = false;
let data = null;
let saving = Promise.resolve(); // writes run one after another
let unsaved = 0;
let failure = ''; // the last failed write in the current run of writes
const pendingIds = new Set(); // rows with a write on the way

const isArchive = () => parseRoute(location.hash).archive;
const isSearching = () => Boolean(filters.query.trim() || filters.tags.length);
// Search results are always grouped by category.
const isByTag = () => !isSearching() && parseRoute(location.hash).tags !== undefined;
const dialogBody = (id) => $(id).querySelector('.body');

function showConnect(text = tr('Connect your storage to see your list.')) {
  data = null;
  render();
  say($('status'), text);
  $('list').replaceChildren(h('div', { className: 'recover' }, connectChoices({ onConnected: reload })));
}

async function reload() {
  const store = connectedStore();
  if (!store) {
    showConnect();
    return;
  }
  if (!data) say($('status'), tr('Loading…'));
  try {
    ({ data } = await store.load());
    say($('status'), '');
  } catch (error) {
    if (error.name === 'NotConnectedError') {
      showConnect(error.message);
      return;
    }
    data = null;
    say($('status'), error.message, true);
  }
  render();
  if (data) checkSoon(0);
  if (!data) $('list').replaceChildren(h('div', { className: 'recover' },
    h('button', { type: 'button', className: 'primary', onclick: reload }, tr('Retry')),
    h('button', { type: 'button', onclick: openSettings }, tr('Open Settings'))));
}

// The toast stays in view wherever the reader has scrolled.
// Errors, and offers to undo, wait to be dismissed.
let toastTimer;
function hideToast() {
  const toast = $('toast');
  // Keep it while the pointer or keyboard is on it.
  if (toast.matches(':hover, :focus-within')) toastTimer = setTimeout(hideToast, 2000);
  else toast.classList.remove('show');
}

function notify(text, { error = false, undo, undoLabel = tr('Undo'), wait = false } = {}) {
  clearTimeout(toastTimer);
  say($('toast-text'), text, error);
  $('toast-undo').hidden = !undo;
  $('toast-undo').textContent = undoLabel;
  $('toast-undo').onclick = undo ?? null;
  $('toast-close').hidden = !error && !undo;
  $('toast').classList.add('show');
  if (!error && !undo && !wait) toastTimer = setTimeout(hideToast, 4000);
}

// Runs one change (a description, see changes.js) through the write protocol, after any that
// are already waiting. Reports in `output` (a dialog's status line) or in the toast. Returns true
// on success. `onSaved(result)` records the change before the page is redrawn; `done(result)` may
// use it. `onFailed(error)` may offer something in the failure message.
function change(description, { output, done = tr('Saved.'), offer, onSaved, onFailed } = {}) {
  const report = (text, options) => (output ? say(output, text, options?.error) : notify(text, options));
  if (!unsaved) failure = '';
  unsaved++;
  const result = saving.then(async () => {
    report(tr('Saving…'), { wait: true });
    try {
      const store = connectedStore();
      if (!store) throw new Error(tr('Not connected. Connect your storage in Settings.'));
      let value;
      ({ data, result: value } = await store.save(description));
      checkSoon();
      onSaved?.(value);
      // A change made in a dialog happens behind it, so there is nothing to watch.
      await (output ? render() : morphList(render));
      const text = typeof done === 'function' ? done(value) : done;
      const options = offer?.() ?? {};
      if (output) say(output, text);
      // A later success must not hide an earlier failure.
      else if (failure) notify(failure, { ...options, error: true });
      else notify(options.text ?? text, options);
      return true;
    } catch (error) {
      if (!output) failure = error.message;
      report(error.message, { ...onFailed?.(error), error: true });
      return false;
    }
  }).finally(() => { unsaved--; });
  saving = result;
  return result;
}

// The check after writing (user-storage-spec.md §3.2.1): a little after each write, and after
// each load, read the file again and save once more any change of this browser that another
// browser overwrote. It waits for the writes already on their way.
let checkTimer;
function checkSoon(delay = CHECK_AFTER) {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(() => {
    const store = connectedStore();
    if (!store) return;
    unsaved++;
    saving = saving.then(async () => {
      try {
        const { data: fresh, repaired, failed, next } = await store.check();
        if (next !== null) checkSoon(next);
        if (fresh && (repaired.length || failed.length)) {
          data = fresh;
          render();
        }
        if (failed.length) {
          notify(tr('A change made here was undone in another browser and could not be saved again: {reason}', { reason: failed[0].message }), { error: true });
        } else if (repaired.length) {
          notify(trn(repaired.length, 'Another browser overwrote a change made here. It is saved again.',
            'Another browser overwrote {n} changes made here. They are saved again.'));
        }
      } catch { /* the next load checks again */ }
    }).finally(() => { unsaved--; });
  }, delay + 100);
}

// One write per row at a time; the row shows that it is waiting.
async function changeRow(id, ...args) {
  if (pendingIds.has(id)) return false;
  pendingIds.add(id);
  rowFor(id)?.setAttribute('aria-busy', 'true');
  const ok = await change(...args);
  pendingIds.delete(id);
  rowFor(id)?.removeAttribute('aria-busy');
  return ok;
}

const rowFor = (id) => $('list').querySelector(`.link[data-id="${CSS.escape(id)}"]`);

const quote = (text) => `“${text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text}”`;
const forget = (list, entries) => {
  for (const entry of entries) {
    const at = list.indexOf(entry);
    if (at >= 0) list.splice(at, 1);
  }
};

// What the message offers after one archive, or several in a row.
function archiveOffer() {
  if (!batch.length) return {};
  const entries = [...batch];
  const kinds = new Set(entries.map((e) => e.archived));
  const n = entries.length;
  const title = quote(entries[0].title);
  const { archived } = entries[0];
  let text;
  if (n === 1) text = archived ? tr('Archived: {title}', { title }) : tr('Moved back: {title}', { title });
  else if (kinds.size > 1) text = tr('{n} links changed.', { n });
  else text = archived ? tr('{n} links archived.', { n }) : tr('{n} links moved back.', { n });
  return {
    text,
    undoLabel: n > 1 ? tr('Undo all ({n})', { n }) : tr('Undo'),
    undo: () => revert(entries),
  };
}

function archiveLink(link, archive) {
  changeRow(link.id, { op: 'archive', id: link.id, at: archive ? now() : null }, {
    onSaved: ({ from, to }) => {
      const entry = { type: 'archive', id: link.id, from, to, archived: archive, title: displayTitle(link), category: link.category, tags: link.tags };
      undoable.push(entry);
      batch.push(entry);
    },
    offer: archiveOffer,
    // Earlier archives in the run can still be undone.
    onFailed: archiveOffer,
  });
}

// Reverses archive changes (several at once, in one commit) or one change made in Manage.
async function revert(entries, { output } = {}) {
  if (undoing || !entries.every((e) => undoable.includes(e))) return false;
  undoing = true;
  if (!output) $('list').focus({ preventScroll: true }); // the Undo button is about to go
  const [first] = entries;
  const taxonomy = first.type === 'taxonomy';
  let stale = false;
  const ok = await change(
    taxonomy ? { op: 'revertTaxonomy', record: first.record }
      : { op: 'revertArchive', items: entries.map(({ id, from, to }) => ({ id, from, to })) },
    {
      output,
      done: tr('Undone.'),
      onSaved: () => { forget(undoable, entries); forget(batch, entries); },
      onFailed: (error) => {
        // The change no longer applies, as opposed to the storage failing.
        stale = Boolean(error.inChange);
        return stale ? {} : { undo: () => revert(entries), undoLabel: tr('Try again') };
      },
    },
  );
  undoing = false;
  // It can never succeed now, so stop offering it.
  if (stale) { forget(undoable, entries); forget(batch, entries); }
  if (ok && !output && !taxonomy && entries.length === 1) showLink(first);
  return ok;
}

// Takes the reader back to a restored link, wherever it belongs.
function showLink({ id, category, tags }) {
  if (!rowFor(id) && !isSearching()) {
    const route = parseRoute(location.hash);
    // By tag, add one of the link's tags to the selection if that is what it takes.
    const next = isByTag() && tags.length
      ? { ...route, tags: [...new Set([...route.tags, tags[0]])], all: false }
      : { archive: route.archive, category };
    history.replaceState(null, '', routeHash(next));
    render();
  }
  const row = rowFor(id);
  if (!row) return;
  row.scrollIntoView({ block: 'nearest' });
  row.querySelector('[data-key="archive"]').focus({ preventScroll: true });
}

// Rendering replaces the controls, so note where focus was and put it back.
// If that row is gone, the same control on the row now in its place gets it.
function keepFocus(draw) {
  const el = document.activeElement;
  const area = [$('list'), $('tagbar')].find((node) => node.contains(el) && node !== el);
  if (!area) return draw();
  const key = el.dataset.key;
  const index = [...area.querySelectorAll('.link')].indexOf(el.closest('.link'));
  const id = el.closest('.link')?.dataset.id;
  draw();
  const rows = area.querySelectorAll('.link');
  const row = (id && rowFor(id)) || rows[Math.min(index, rows.length - 1)];
  const scope = area === $('list') ? row : area;
  const next = key && scope?.querySelector(`[data-key="${CSS.escape(key)}"]`);
  (next || $('list')).focus({ preventScroll: true });
}

// Set through the CSSOM, which the page's security policy allows.
function hued(el, name, byTag = false) {
  el.classList.add('hued');
  el.style.setProperty('--h', byTag ? tagHue(name, data.categories) : categoryHue(data.categories.indexOf(name)));
  return el;
}

const newestFirst = (a, b) => b.addedAt.localeCompare(a.addedAt);

function linkItem(link) {
  const safe = normalizeUrl(link.url) !== null;
  const archived = Boolean(link.archivedAt);
  const title = displayTitle(link);
  const act = (label, key, run) => {
    const button = h('button', { type: 'button', ariaLabel: `${label}: ${title}`, onclick: run }, label);
    button.dataset.key = key;
    return button;
  };
  // Under a tag's heading the links come from many categories, so each says which.
  let from = null;
  if (isByTag()) {
    const href = routeHash({ archive: archived, category: link.category });
    from = hued(h('a', { className: 'from', href }, categoryLabel(link.category)), link.category);
    from.dataset.key = 'from';
  }
  const row = hued(h('li', { className: 'link' },
    h('div', {},
      h('a', {
        className: 'link-title', href: safe ? link.url : undefined, target: '_blank', rel: 'noopener noreferrer',
      }, title),
      h('div', { className: 'meta' },
        h('span', {}, safe ? new URL(link.url).hostname.replace(/^www\./, '') : link.url),
        h('time', { dateTime: link.addedAt }, new Date(link.addedAt).toLocaleDateString(dateLocale(), { dateStyle: 'medium' })),
        from,
        // A tag that only repeats the category adds nothing.
        link.tags.filter((t) => isSelected(t) || t.toLocaleLowerCase() !== link.category.toLocaleLowerCase())
          .map((t) => tagButton(t))),
      link.note && h('p', { className: 'note' }, link.note)),
    h('div', { className: 'link-actions' },
      act(tr('Edit'), 'edit', () => openEdit(link)),
      act(archived ? tr('Unarchive') : tr('Archive'), 'archive', () => archiveLink(link, !archived)),
      act(tr('Delete'), 'delete', () => confirmDelete(link)))), link.category);
  row.dataset.id = link.id;
  if (pendingIds.has(link.id)) row.setAttribute('aria-busy', 'true');
  row.querySelector('.link-title').dataset.key = 'title';
  return row;
}

const isSelected = (tag) => (isByTag() ? parseRoute(location.hash).tags : filters.tags).includes(tag);

function tagButton(tag, count) {
  const button = h('button', {
    type: 'button', className: 'tag', ariaPressed: String(isSelected(tag)), onclick: () => toggleTag(tag),
  }, tag, typeof count === 'number' && h('span', { className: 'count' }, String(count)));
  button.dataset.key = `tag:${tag}`;
  return button;
}

function toggleTag(tag) {
  // By tag, this adds to or takes from the selection, which lives in the address.
  if (isByTag()) {
    const route = parseRoute(location.hash);
    const tags = route.tags.includes(tag) ? route.tags.filter((t) => t !== tag) : [...route.tags, tag];
    location.hash = routeHash({ ...route, tags }); // hashchange renders
    return;
  }
  // While browsing a category, a tag narrows it; "All results" widens it.
  if (!isSearching()) filters.within = current;
  filters.tags = filters.tags.includes(tag) ? filters.tags.filter((t) => t !== tag) : [...filters.tags, tag];
  render();
}

// Brings the top of the results back when the reader has scrolled past it.
function showTop() {
  if ($('browse').getBoundingClientRect().top < 0) $('browse').scrollIntoView();
}

// Called by the rail and the picker. An empty name means all search results.
function chooseCategory(name) {
  filters.within = isSearching() ? name : '';
  const hash = name && routeHash({ archive: isArchive(), category: name });
  if (hash && hash !== location.hash) location.hash = hash; // hashchange renders
  else showView();
}

// Draws the view that was chosen, moving there if it is a different category.
function showView() {
  const update = () => {
    render();
    showTop();
  };
  const { category } = parseRoute(location.hash);
  const target = isSearching() ? filters.within : category;
  if (data && isByTag()) morphList(update);
  else if (data && target && target !== shownCategory) morphCategory(target, update);
  else update();
}

function renderCategories(names, counts, total, selected) {
  const archive = isArchive();
  const rail = $('rail');
  const hadFocus = rail.contains(document.activeElement);
  const item = (label, count, isCurrent, props, tag = 'a') => h('li', {}, h(tag, {
    className: 'rail-item', ariaCurrent: isCurrent ? 'true' : null, ...props,
  }, h('span', {}, label), h('span', { className: 'count' }, String(count))));
  const all = isSearching() ? [item(tr('All results'), total, !selected, {
    type: 'button', onclick: () => chooseCategory(''),
  }, 'button')] : [];
  $('rail-list').replaceChildren(...all, ...names.map((name) => hued(item(categoryLabel(name), counts.get(name) ?? 0, name === selected, {
    href: routeHash({ archive, category: name }),
    onclick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      chooseCategory(name);
    },
  }), name)));
  rail.hidden = !names.length;
  if (hadFocus) rail.querySelector('[aria-current]')?.focus();
  // Scroll only the list of categories, never the page, to show the open one.
  const open = rail.querySelector('[aria-current]');
  if (open) {
    const box = rail.getBoundingClientRect();
    const spot = open.getBoundingClientRect();
    if (spot.top < box.top) rail.scrollTop -= box.top - spot.top;
    else if (spot.bottom > box.bottom) rail.scrollTop += spot.bottom - box.bottom;
  }

  options($('category-filter'), [
    ...(isSearching() ? [['', `${tr('All results')} (${total})`]] : []),
    ...names.map((name) => [name, `${categoryLabel(name)} (${counts.get(name) ?? 0})`]),
  ], selected);
  $('category-filter').hidden = !names.length;
}

function render() {
  keepFocus(draw);
}

function draw() {
  const route = parseRoute(location.hash);
  const { archive } = route;
  $('nav-main').ariaCurrent = archive ? null : 'page';
  $('nav-archive').ariaCurrent = archive ? 'page' : null;
  $('open-manage').disabled = !data;
  if (!data) {
    $('list').replaceChildren();
    $('tagbar').replaceChildren();
    $('rail').hidden = true;
    $('category-filter').hidden = true;
    $('by').hidden = true;
    $('tagtools').hidden = true;
    $('summary').textContent = '';
    $('clear-search').hidden = true;
    return;
  }

  // Drop filters that point at renamed or removed names.
  const tags = allTags(data);
  const inView = data.links.filter((l) => Boolean(l.archivedAt) === archive);
  filters.tags = filters.tags.filter((t) => inView.some((l) => l.tags.includes(t)));
  const searching = isSearching();
  if (!searching) filters.within = '';

  const byTag = isByTag();
  $('by').hidden = searching;
  // Moving between the list and the archive keeps the way of browsing.
  const keep = byTag ? { tags: route.tags, all: route.all } : null;
  $('nav-main').href = keep ? routeHash(keep) : '#';
  $('nav-archive').href = keep ? routeHash({ ...keep, archive: true }) : '#archive';
  $('by-category').href = routeHash({ archive });
  $('by-tag').href = routeHash({ archive, tags: [] });
  $('by-category').ariaCurrent = byTag ? null : 'true';
  $('by-tag').ariaCurrent = byTag ? 'true' : null;
  $('tagbar').classList.toggle('picker', byTag);
  $('tagtools').hidden = !byTag || !inView.some((l) => l.tags.length);
  if (byTag) {
    drawByTag(route, tags, inView);
    return;
  }

  const order = sortedCategories(data);
  const shown = searching ? inView.filter((l) => matches(l, filters)) : inView;
  const counts = countByCategory(shown);
  if (!counts.get(filters.within)) filters.within = '';
  if (!searching) {
    // Stay on a category that has just been emptied, rather than jumping to another.
    const stay = shownCategory && shownArchive === archive && data.categories.includes(shownCategory)
      && (route.category || shownCategory) === shownCategory;
    current = stay ? shownCategory : pickCategory(order, counts, route.category, localStorage.getItem(LAST_CATEGORY));
    if (current) localStorage.setItem(LAST_CATEGORY, current);
    if (route.category && current && route.category !== current) {
      history.replaceState(null, '', routeHash({ archive, category: current }));
    }
  }
  const selected = searching ? filters.within : current;
  shownCategory = selected;
  shownArchive = archive;
  const visible = selected ? shown.filter((l) => l.category === selected) : shown;

  renderCategories(order.filter((name) => counts.get(name) || (!searching && name === selected)),
    counts, shown.length, selected);
  $('tagbar').replaceChildren(...narrowingTags(visible, tags, filters.tags).map((t) => tagButton(t)));

  const summary = searching
    ? trn(visible.length, '{n} result in {category}', '{n} results in {category}', { category: categoryLabel(selected) || tr('all categories') }) : '';
  if ($('summary').textContent !== summary) $('summary').textContent = summary;
  $('clear-search').hidden = !searching;

  const sections = order.flatMap((name) => {
    const links = visible.filter((l) => l.category === name).sort(newestFirst);
    if (!links.length) return [];
    return hued(h('section', { className: 'category' },
      h('h2', {}, categoryLabel(name), h('span', { className: 'count' }, String(links.length))),
      h('ul', { className: 'links' }, links.map(linkItem))), name);
  });
  const emptyText = inView.length ? tr('No links match your search and filters.')
    : archive ? tr('Nothing archived yet.') : tr('No links yet. Save one with the bookmarklet or the extension.');
  const emptied = !searching && selected && !visible.length;
  $('list').replaceChildren(...(emptied ? [clearedCategory(selected, archive, pickCategory(order, counts))]
    : sections.length ? sections : [h('p', { className: 'empty' }, emptyText)]));
}

function clearedCategory(name, archive, next) {
  const last = undoable.at(-1);
  const canUndo = last?.type === 'archive' && last.category === name;
  const category = categoryLabel(name);
  return hued(h('section', { className: 'category' },
    h('h2', {}, category, h('span', { className: 'count' }, '0')),
    h('p', { className: 'empty' }, archive ? tr('Nothing archived in {category}.', { category }) : tr('Nothing left in {category}.', { category })),
    h('div', { className: 'recover' },
      canUndo && h('button', { type: 'button', className: 'primary', onclick: () => revert([last]) }, tr('Undo')),
      next && h('button', { type: 'button', onclick: () => chooseCategory(next) }, tr('Go to {category}', { category: categoryLabel(next) })))), name);
}

// Every tag at once, to select any number of them; their links form one list.
function drawByTag(route, tags, inView) {
  const { archive, all } = route;
  const selected = route.tags.filter((t) => tags.includes(t));
  if (selected.length !== route.tags.length) {
    history.replaceState(null, '', routeHash({ archive, tags: selected, all }));
  }
  shownCategory = '';
  $('rail').hidden = true;
  $('category-filter').hidden = true;
  $('summary').textContent = '';
  $('clear-search').hidden = true;
  $('match-any').href = routeHash({ archive, tags: selected });
  $('match-all').href = routeHash({ archive, tags: selected, all: true });
  $('match-any').ariaCurrent = all ? null : 'true';
  $('match-all').ariaCurrent = all ? 'true' : null;
  $('clear-tags').hidden = !selected.length;
  $('clear-tags').href = routeHash({ archive, tags: [], all });

  const visible = selected.length ? inView.filter((l) => matchesTags(l, selected, all)).sort(newestFirst) : [];
  // With "all", a count says how many links would remain after adding that tag.
  const narrowing = all && selected.length > 0;
  const totals = countByTag(inView);
  const counts = narrowing ? countByTag(visible) : totals;
  $('tagbar').replaceChildren(...tags.filter((t) => selected.includes(t) || totals.get(t)).map((tag) => {
    const count = counts.get(tag) ?? 0;
    const button = hued(tagButton(tag, count), tag, true);
    button.disabled = !count && !selected.includes(tag);
    return button;
  }));

  if (!selected.length) {
    const empty = inView.some((l) => l.tags.length) ? tr('Select one or more tags to see their links.')
      : archive ? tr('No archived links have tags.') : tr('No links have tags yet. Add them with Edit.');
    $('list').replaceChildren(h('p', { className: 'empty' }, empty));
    return;
  }
  const name = selected.join(all ? ' + ' : ', ');
  const last = undoable.at(-1);
  const canUndo = !visible.length && last?.type === 'archive' && matchesTags(last, selected, all);
  $('list').replaceChildren(hued(h('section', { className: 'category' },
    h('h2', {}, name, h('span', { className: 'count' }, String(visible.length))),
    visible.length ? h('ul', { className: 'links' }, visible.map(linkItem)) : [
      h('p', { className: 'empty' }, tr('No links match this selection.')),
      canUndo && h('div', { className: 'recover' },
        h('button', { type: 'button', className: 'primary', onclick: () => revert([last]) }, tr('Undo'))),
    ]), selected[0], true));
}

function openEdit(link) {
  const title = h('input', { type: 'text', value: link.title, required: true, autofocus: true });
  const category = categoryPicker();
  category.fill(data, link.category);
  const tags = tagInput(link.tags);
  tags.setKnown(allTags(data));
  const note = h('textarea', { rows: 4, value: link.note });
  const output = status();
  const submit = h('button', { type: 'submit', className: 'primary' }, tr('Save changes'));
  const cancel = h('button', { type: 'button', onclick: () => $('edit').close() }, tr('Cancel'));
  const listed = displayTitle(link);
  const titleHint = listed !== link.title && h('span', { className: 'hint', id: 'edit-title-hint' }, tr('Shown in the list as “{title}”.', { title: listed }));
  if (titleHint) title.setAttribute('aria-describedby', titleHint.id);
  dialogBody('edit').replaceChildren(h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const fields = { title: title.value, category: category.value, tags: tags.value, note: note.value };
      submit.disabled = true;
      const ok = await change({ op: 'update', id: link.id, fields }, { output });
      submit.disabled = false;
      if (!ok) return;
      $('edit').close();
      (rowFor(link.id)?.querySelector('[data-key="edit"]') ?? $('list')).focus({ preventScroll: true });
      batch = [];
      notify(tr('Changes saved.'));
    },
  }, field(tr('Title'), title, titleHint || ''), category.element, tags.element, field(tr('Note'), note),
  h('div', { className: 'actions' }, cancel, submit), output));
  $('edit').showModal();
}

function confirmDelete(link) {
  const dialog = $('confirm');
  $('confirm-text').textContent = tr('“{title}” will be removed. To get it back later, restore an earlier version of your list in {storage}.', {
    title: displayTitle(link), storage: connectedStore()?.name ?? tr('your storage'),
  });
  dialog.returnValue = '';
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'delete') {
      changeRow(link.id, { op: 'delete', id: link.id }, { done: tr('Deleted.'), onSaved: () => { batch = []; } });
    }
  }, { once: true });
  dialog.showModal();
}

const links = (n) => trn(n, '{n} link', '{n} links');
let manageEntry = null; // the last change made in the open Manage dialog

function renderManage(output = status(), undoEntry = null) {
  const select = (values, label) => {
    const el = h('select', { required: true });
    options(el, [['', tr('Choose…')], ...values]);
    return { el, field: field(label, el) };
  };
  const text = (label) => {
    const el = h('input', { type: 'text', required: true, autocomplete: 'off' });
    return { el, field: field(label, el) };
  };
  const same = (names) => names.map((name) => [name, name]);
  // One small form per operation. `describe(...values)` gives the change; all but Create first
  // say what will happen (`plan`).
  const action = (button, controls, describe, plan) => {
    const values = () => controls.map((c) => c.el.value.trim());
    const form = h('form', {
      className: 'row',
      onsubmit: async (event) => {
        event.preventDefault();
        const args = values();
        const closeQuestion = () => dialogBody('manage').querySelector('.confirm')?.remove();
        closeQuestion();
        const description = describe(...args);
        if (!plan) {
          if (await change(description, { output })) renderManage(output);
          return;
        }
        // Try it on a copy, to report mistakes now and count what it touches.
        let trial;
        try {
          trial = applyChange(structuredClone(data), description);
        } catch (error) {
          say(output, error.message, true);
          return;
        }
        say(output, '');
        const question = plan(trial.links.length, ...args);
        const submit = form.querySelector('button[type="submit"]');
        const cancel = h('button', { type: 'button', onclick: () => { closeQuestion(); submit.focus(); } }, tr('Cancel'));
        const confirm = h('button', {
          type: 'button', className: 'primary',
          onclick: async () => {
            confirm.disabled = true;
            let entry;
            const ok = await change(description, {
              output,
              onSaved: (record) => {
                const { done } = plan(record.links.length, ...args);
                entry = { type: 'taxonomy', record, done };
                undoable.push(entry);
                manageEntry = entry;
                batch = [];
              },
              done: () => entry.done,
            });
            if (ok) renderManage(output, entry);
            else closeQuestion();
          },
        }, question.confirm);
        form.after(h('div', { className: 'confirm', role: 'group', ariaLabel: tr('Confirm change') },
          h('p', { role: 'alert' }, question.question), h('div', { className: 'actions' }, cancel, confirm)));
        cancel.focus();
        cancel.parentElement.scrollIntoView({ block: 'nearest' });
      },
    }, controls.map((c) => c.field), h('button', { type: 'submit' }, button));
    // A question about other choices no longer applies.
    form.addEventListener('input', () => {
      if (form.nextElementSibling?.className === 'confirm') form.nextElementSibling.remove();
    });
    return form;
  };

  const categories = sortedCategories(data);
  const movable = categories.filter((c) => c !== INBOX);
  const tags = allTags(data);
  const count = (name) => data.links.filter((l) => l.category === name).length;

  const create = [text(tr('New category'))];
  const rename = [select(same(movable), tr('Rename category')), text(tr('To'))];
  const merge = [select(same(movable), tr('Merge category')), select(categoryOptions(categories), tr('Into'))];

  // Deleting a non-empty category asks where its links go.
  const doomed = select(same(movable), tr('Delete category'));
  const destination = select(categoryOptions(categories), tr('Move its links to'));
  destination.field.hidden = true;
  destination.el.required = false;
  doomed.el.addEventListener('change', () => {
    const used = doomed.el.value && count(doomed.el.value) > 0;
    destination.field.hidden = !used;
    destination.el.required = Boolean(used);
    options(destination.el, [['', tr('Choose…')], ...categoryOptions(categories.filter((c) => c !== doomed.el.value))]);
  });

  const tagRename = [select(same(tags), tr('Rename tag')), text(tr('To'))];
  const tagMerge = [select(same(tags), tr('Merge tag')), select(same(tags), tr('Into'))];

  dialogBody('manage').replaceChildren(
    h('ul', { className: 'totals', ariaLabel: tr('Links in each category') },
      categories.map((c) => hued(h('li', {}, categoryLabel(c), ' ', h('strong', {}, String(count(c)))), c))),
    h('h2', {}, tr('Categories')),
    action(tr('Create'), create, (name) => ({ op: 'createCategory', name })),
    action(tr('Rename'), rename, (from, to) => ({ op: 'renameCategory', from, to }), (n, a, b) => ({
      question: trn(n, 'Rename “{a}” to “{b}”? {n} link will move to the new name.',
        'Rename “{a}” to “{b}”? {n} links will move to the new name.', { a, b }),
      confirm: tr('Rename to {name}', { name: b }),
      done: tr('Renamed “{a}” to “{b}”.', { a, b }),
    })),
    action(tr('Merge'), merge, (from, into) => ({ op: 'mergeCategory', from, into }), (n, a, b) => ({
      question: tr('Move {links} from “{a}” into “{b}” and remove “{a}”?', { links: links(n), a, b: categoryLabel(b) }),
      confirm: tr('Merge into {name}', { name: categoryLabel(b) }),
      done: tr('Merged “{a}” into “{b}” ({links}).', { links: links(n), a, b: categoryLabel(b) }),
    })),
    action(tr('Delete'), [doomed, destination],
      (name, moveTo) => ({ op: 'deleteCategory', name, ...(destination.field.hidden ? {} : { moveTo }) }),
      (n, a, b) => ({
        question: n ? trn(n, 'Delete “{a}” and move its {n} link to “{b}”?', 'Delete “{a}” and move its {n} links to “{b}”?', { a, b: categoryLabel(b) })
          : tr('Delete the empty category “{a}”?', { a }),
        confirm: tr('Delete {name}', { name: a }),
        done: n ? tr('Deleted “{a}” and moved {links} to “{b}”.', { links: links(n), a, b: categoryLabel(b) })
          : tr('Deleted “{a}”.', { a }),
      })),
    h('h2', {}, tr('Tags')),
    action(tr('Rename'), tagRename, (from, to) => ({ op: 'renameTag', from, to }), (n, a, b) => {
      const clash = tags.find((t) => t !== a && t.toLocaleLowerCase() === b.toLocaleLowerCase());
      return {
        question: clash ? trn(n, '“{clash}” already exists, so this merges the two tags. {n} link will change.',
          '“{clash}” already exists, so this merges the two tags. {n} links will change.', { clash })
          : tr('Rename the tag “{a}” to “{b}” on {links}?', { a, b, links: links(n) }),
        confirm: clash ? tr('Merge the tags') : tr('Rename to {name}', { name: b }),
        done: tr('Renamed the tag “{a}” to “{b}” ({links}).', { a, b, links: links(n) }),
      };
    }),
    action(tr('Merge'), tagMerge, (from, into) => ({ op: 'mergeTag', from, into }), (n, a, b) => ({
      question: tr('Replace the tag “{a}” with “{b}” on {links} and remove “{a}”?', { a, b, links: links(n) }),
      confirm: tr('Merge into {name}', { name: b }),
      done: tr('Merged the tag “{a}” into “{b}” ({links}).', { a, b, links: links(n) }),
    })),
    output,
  );
  if (undoEntry) {
    const undo = h('button', {
      type: 'button',
      onclick: async () => {
        undo.disabled = true;
        if (await revert([undoEntry], { output })) {
          manageEntry = null;
          renderManage(output);
        } else undo.disabled = false;
      },
    }, tr('Undo'));
    const result = h('div', { className: 'result' }, undo);
    output.after(result);
    undo.focus();
    result.scrollIntoView({ block: 'nearest' });
  }
}

async function openSettings() {
  await mountSettings(dialogBody('settings'), {
    store: connectedStore(),
    onChange: () => { $('settings').close(); data = null; reload(); },
    // The page starts again in the new language, after the writes on their way.
    onLanguage: (code) => { chooseLanguage(code); saving.finally(() => location.reload()); },
    onImport: (list, output) => change({ op: 'merge', list }, {
      output,
      onSaved: () => { batch = []; },
      done: ({ added, skipped }) => (skipped
        ? trn(added, 'Imported {n} link; {skipped} already in your list or not web pages.',
          'Imported {n} links; {skipped} already in your list or not web pages.', { skipped })
        : trn(added, 'Imported {n} link.', 'Imported {n} links.')),
    }),
  });
  if (!$('settings').open) $('settings').showModal();
}

$('query').addEventListener('input', (e) => { filters.query = e.target.value; render(); showTop(); });
$('category-filter').addEventListener('change', (e) => chooseCategory(e.target.value));
$('clear-search').addEventListener('click', () => {
  Object.assign(filters, { query: '', tags: [], within: '' });
  $('query').value = '';
  render();
  $('query').focus();
});
$('toast-close').addEventListener('click', () => {
  $('toast').classList.remove('show');
  batch = []; // the next archive starts a new run
  $('list').focus({ preventScroll: true });
});
$('skip').addEventListener('click', () => $('list').focus());
$('open-manage').addEventListener('click', () => {
  manageEntry = null;
  renderManage();
  $('manage').showModal();
});
// Keep Undo within reach after the dialog is gone.
$('manage').addEventListener('close', () => {
  const entry = manageEntry;
  if (entry && undoable.includes(entry)) notify(entry.done, { undo: () => revert([entry]) });
});
// Undo the latest change from anywhere on the page, without finding the button.
document.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  if (!undoable.length) return;
  event.preventDefault();
  revert([undoable.at(-1)]);
});
$('open-settings').addEventListener('click', openSettings);
window.addEventListener('hashchange', () => {
  if (location.hash === '#settings') openSettings();
  showView();
});
// Connected or disconnected in another tab.
onConnectionChange(() => { data = null; reload(); });
// Pick up links saved from the popup or another browser.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !unsaved && !document.querySelector('dialog[open]')) reload();
});

$('donate').href = DONATE_URL;

if (window.top === window) {
  reload();
  if (location.hash === '#settings') openSettings();
}
