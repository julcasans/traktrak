// DOM pieces shared by the site, the bookmarklet popup and the extension.
// User data only ever reaches the DOM as text or as properties, never as HTML.
import { tr, trn, trParts } from './i18n.js';
import { LANGUAGES, chosenLanguage } from './locale.js';
import { INBOX, categoryLabel, DuplicateError, allTags, cleanTags, findDuplicate, findCategory, normalizeUrl, newId, now, validateData } from './core.js';
import { client } from './storage.js';

// The donations page (user-storage-spec.md §8). site/index.html has the same address;
// tests/headers.test.mjs fails if they differ.
export const DONATE_URL = 'https://ko-fi.com/julcasans';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let uid = 0;
export const field = (label, control, ...extra) => {
  control.id ||= `f${++uid}`;
  return h('div', { className: 'field' }, h('label', { htmlFor: control.id }, label), control, ...extra);
};

export const options = (select, values, selected) => {
  select.replaceChildren(...values.map((v) => (Array.isArray(v) ? new Option(v[1], v[0]) : new Option(v, v))));
  if (selected !== undefined) select.value = selected;
};

export const sortedCategories = (data) => [...data.categories].sort(
  (a, b) => (b === INBOX) - (a === INBOX) || a.localeCompare(b),
);

// Values stay as they are in the file; only the text is translated.
export const categoryOptions = (names) => names.map((name) => [name, categoryLabel(name)]);

export function tagInput(initial = []) {
  let tags = [...initial];
  let known = [];
  const listId = `tags${++uid}`;
  const datalist = h('datalist', { id: listId });
  const input = h('input', { type: 'text', list: listId, autocomplete: 'off', enterKeyHint: 'enter', id: `taginput${uid}` });
  const chips = h('ul', { className: 'chips' });

  function render() {
    chips.replaceChildren(...tags.map((tag) => h('li', { className: 'chip' }, tag, h('button', {
      type: 'button', ariaLabel: tr('Remove tag {tag}', { tag }),
      onclick: () => { tags = tags.filter((t) => t !== tag); render(); input.focus(); },
    }, '×'))));
    datalist.replaceChildren(...known.filter((t) => !tags.includes(t)).map((t) => new Option(t)));
  }

  function flush() {
    if (!input.value.trim()) return;
    tags = cleanTags([...tags, ...input.value.split(',')], known);
    input.value = '';
    render();
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value.trim()) {
      event.preventDefault();
      if (!event.isComposing && event.keyCode !== 229) flush();
    } else if (event.key === 'Backspace' && !input.value && tags.length) {
      tags.pop();
      render();
    }
  });
  input.addEventListener('input', () => { if (input.value.includes(',')) flush(); });
  input.addEventListener('change', flush);
  render();

  return {
    element: h('div', { className: 'field' },
      h('label', { htmlFor: input.id }, tr('Tags (Enter or comma to add)')), chips, input, datalist),
    get value() { flush(); return [...tags]; },
    set value(next) { tags = [...next]; input.value = ''; render(); },
    setKnown(next) { known = next; render(); },
  };
}

const NEW = '\u0000new';

export function categoryPicker() {
  const select = h('select', {});
  const name = h('input', { type: 'text', autocomplete: 'off' });
  const nameField = field(tr('New category name'), name);
  const sync = () => {
    const isNew = select.value === NEW;
    nameField.hidden = !isNew;
    name.required = isNew;
  };
  select.addEventListener('change', () => { sync(); if (select.value === NEW) name.focus(); });
  return {
    element: h('div', {}, field(tr('Category'), select), nameField),
    fill(data, selected = INBOX) {
      options(select, [...categoryOptions(sortedCategories(data)), [NEW, tr('+ New category')]], findCategory(data, selected) ?? INBOX);
      name.value = '';
      sync();
    },
    get value() { return select.value === NEW ? name.value.trim() : select.value; },
    set value(next) { select.value = next; sync(); },
  };
}

export const status = () => h('p', { className: 'status', role: 'status' });
export const say = (el, text, isError = false) => {
  el.textContent = text;
  el.classList.toggle('error', isError);
};

// The add form (spec §6).
// `note` is text to start the note with (the selection, from the extension).
// `onDisconnected` runs when the browser has lost its connection to the storage.
export async function mountAddForm(root, { store, url = '', title = '', note: text = '', onSaved, onDisconnected }) {
  const message = status();
  root.replaceChildren(message);
  say(message, tr('Loading your list…'));
  let data;
  try {
    ({ data } = await store.load());
  } catch (error) {
    if (error.name === 'NotConnectedError' && onDisconnected) return onDisconnected();
    say(message, error.message, true);
    root.append(h('button', { type: 'button', onclick: () => mountAddForm(root, { store, url, title, note: text, onSaved, onDisconnected }) }, tr('Retry')));
    return;
  }

  const urlInput = h('input', { type: 'url', required: true, value: normalizeUrl(url) ?? url, spellcheck: false });
  const titleInput = h('input', { type: 'text', value: title, autocomplete: 'off' });
  const category = categoryPicker();
  const tags = tagInput();
  const note = h('textarea', { rows: 3, value: text });
  const notice = h('p', { className: 'notice', role: 'status', hidden: true });
  const submit = h('button', { type: 'submit', className: 'primary' }, tr('Save'));
  category.fill(data);
  tags.setKnown(allTags(data));

  let existing = null;
  // Shows the duplicate state and prefills the saved values, so an update loses nothing.
  function checkDuplicate() {
    const found = findDuplicate(data, urlInput.value) ?? null;
    if (found?.id === existing?.id) return;
    existing = found;
    notice.hidden = !found;
    titleInput.readOnly = Boolean(found);
    submit.textContent = found ? tr('Update') : tr('Save');
    category.fill(data, found?.category);
    tags.value = found?.tags ?? [];
    // Text sent with the page goes after the saved note; nothing changes until the user saves.
    const saved = found?.note ?? '';
    note.value = saved.includes(text) ? saved : [saved, text].filter(Boolean).join('\n\n');
    titleInput.value = found ? found.title : title;
    if (found) {
      notice.textContent = found.archivedAt
        ? tr('Already saved in {category} (archived). You can update its category, tags and note.', { category: categoryLabel(found.category) })
        : tr('Already saved in {category}. You can update its category, tags and note.', { category: categoryLabel(found.category) });
    }
  }
  urlInput.addEventListener('change', checkDuplicate);

  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const before = existing?.id;
      checkDuplicate();
      if (existing?.id !== before) return; // let the user see the new state first
      const fields = {
        url: urlInput.value, title: titleInput.value, category: category.value, tags: tags.value, note: note.value,
      };
      const target = existing;
      submit.disabled = true;
      say(message, tr('Saving…'));
      // A description of the change (changes.js), so it can be applied again if it is overwritten.
      const change = target
        ? { op: 'update', id: target.id, fields: { category: fields.category, tags: fields.tags, note: fields.note } }
        : { op: 'add', fields: { ...fields, id: newId(), addedAt: now() } };
      try {
        const { data: fresh, result } = await store.save(change);
        data = fresh;
        form.hidden = true;
        say(message, target ? tr('Updated.') : tr('Saved.'));
        onSaved?.(result);
      } catch (error) {
        submit.disabled = false;
        if (error instanceof DuplicateError) {
          // Saved elsewhere while this form was open.
          try { ({ data } = await store.load()); } catch { /* keep what we have */ }
          checkDuplicate();
          say(message, '');
        } else {
          say(message, error.message, true);
        }
      }
    },
  },
  field(tr('URL'), urlInput), field(tr('Title'), titleInput), notice, category.element, tags.element, field(tr('Note (optional)'), note),
  h('div', { className: 'actions' }, submit));

  say(message, '');
  root.replaceChildren(form, message);
  checkDuplicate();
  titleInput.focus();
}

// One button per storage provider (spec §4.1). Must be clicked: connecting opens a popup.
export function connectChoices({ onConnected }) {
  const message = status();
  const buttons = client.providers.map(({ id: provider, name }) => h('button', {
    type: 'button',
    className: 'primary',
    onclick: async () => {
      for (const button of buttons) button.disabled = true;
      say(message, tr('Waiting for {name}… Finish signing in in the window that opened.', { name }));
      try {
        await client.connect(provider);
        say(message, tr('Connected to {name}.', { name }));
        onConnected?.(provider);
      } catch (error) {
        say(message, error.message, true);
      } finally {
        for (const button of buttons) button.disabled = false;
      }
    },
  }, name));
  return h('div', { className: 'connect' },
    h('p', {}, tr('Your list is a file in your storage. We never see it.')),
    h('div', { className: 'actions' }, buttons),
    message);
}

// The connection panel (spec §4.1). `store` is null when this browser has no connection.
// `onLanguage(code)` runs when the user chooses a language ('' is the browser's).
// `onImport(list, output)` saves the links of an imported file and reports in `output`.
const donation = () => h('p', { className: 'hint' }, trParts('TrakTrak is free. If it is useful to you, you can {link}.', {
  link: h('a', { href: DONATE_URL, target: '_blank', rel: 'noopener noreferrer' }, tr('support it on Ko-fi')),
}));

function languagePicker(onLanguage) {
  const select = h('select', { onchange: () => onLanguage(select.value) });
  options(select, [['', tr('Same as the browser')], ...LANGUAGES], chosenLanguage());
  return field(tr('Language'), select);
}

export async function mountSettings(root, { store, onChange, onImport, onLanguage }) {
  if (!store) {
    root.replaceChildren(h('p', {}, tr('Choose where to keep your reading list.')), connectChoices({ onConnected: onChange }),
      languagePicker(onLanguage), donation());
    return;
  }
  const provider = store.providers.find(({ id }) => id === store.provider);
  const who = h('p', {}, tr('Connected to {name}.', { name: store.name }));
  const message = status();
  const folder = h('a', { href: '#', target: '_blank', rel: 'noopener noreferrer' }, tr('the TrakTrak folder of your {name}', { name: store.name }));
  const disconnectButton = h('button', {
    type: 'button',
    onclick: async () => {
      disconnectButton.disabled = true;
      say(message, tr('Disconnecting…'));
      await store.disconnect();
      onChange?.();
    },
  }, tr('Disconnect'));

  const exportButton = h('button', {
    type: 'button',
    onclick: async () => {
      exportButton.disabled = true;
      say(message, tr('Reading your list…'));
      try {
        const { data } = await store.load();
        const { writes, ...list } = data; // the write log means nothing outside this file
        const url = URL.createObjectURL(new Blob([`${JSON.stringify(list, null, 2)}\n`], { type: 'application/json' }));
        h('a', { href: url, download: `traktrak-${now().slice(0, 10)}.json` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        say(message, trn(list.links.length, 'Exported {n} link.', 'Exported {n} links.'));
      } catch (error) {
        say(message, error.message, true);
      } finally {
        exportButton.disabled = false;
      }
    },
  }, tr('Export'));

  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const importButton = h('button', { type: 'button', onclick: () => fileInput.click() }, tr('Import…'));
  fileInput.addEventListener('change', async () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (!file) return;
    let list;
    try {
      const parsed = JSON.parse(await file.text());
      validateData(structuredClone(parsed));
      const { writes, ...rest } = parsed; // the write log of another file means nothing here
      list = rest;
    } catch (error) {
      say(message, error instanceof SyntaxError
        ? tr('{file} is not valid JSON.', { file: file.name })
        : tr('{file} is not a version 1 reading list.', { file: file.name }), true);
      return;
    }
    importButton.disabled = true;
    say(message, tr('Importing…'));
    await onImport?.(list, message);
    importButton.disabled = false;
  });

  root.replaceChildren(
    who,
    h('p', {}, trParts('Your list is {file} in {folder}. {name} keeps its earlier versions.', {
      file: h('code', {}, 'links.json'), folder, name: store.name,
    }), ` ${provider.history}`),
    h('h3', {}, tr('Move your list')),
    h('p', { className: 'hint' }, tr('Export saves a copy of your list as a file. Import adds the links of such a file, or of data/links.json from the GitHub version, to this list; links already in it are skipped.')),
    h('div', { className: 'actions' }, exportButton, importButton, fileInput),
    h('h3', {}, tr('Disconnect')),
    h('p', { className: 'hint' }, provider.revokes
      ? tr('Disconnect forgets the connection in this browser and withdraws TrakTrak\'s access. Your list stays in your storage.')
      : trParts('Disconnect forgets the connection in this browser. Your list stays in your storage. To withdraw TrakTrak\'s access too, remove it in {link}.', {
        link: h('a', { href: provider.manageUrl, target: '_blank', rel: 'noopener noreferrer' }, tr('your {name} account', { name: store.name })),
      })),
    h('div', { className: 'actions' }, disconnectButton),
    message,
    languagePicker(onLanguage),
    donation(),
  );
  store.folderUrl().then((url) => { folder.href = url; }, () => { folder.removeAttribute('href'); });
  try {
    const { name, email } = await store.account();
    who.textContent = tr('Connected to {name} as {who}.', {
      name: store.name, who: [name, email && `(${email})`].filter(Boolean).join(' '),
    });
  } catch (error) {
    if (error.name === 'NotConnectedError') onChange?.();
    else say(message, error.message, true);
  }
}
