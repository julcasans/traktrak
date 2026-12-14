// DOM pieces shared by the site, the bookmarklet popup and the extension.
// User data only ever reaches the DOM as text or as properties, never as HTML.
import { INBOX, DuplicateError, addLink, updateLink, allTags, cleanTags, findDuplicate, findCategory, normalizeUrl } from './core.js';
import { PROVIDERS, connect, disconnect } from './auth.js';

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

export function tagInput(initial = []) {
  let tags = [...initial];
  let known = [];
  const listId = `tags${++uid}`;
  const datalist = h('datalist', { id: listId });
  const input = h('input', { type: 'text', list: listId, autocomplete: 'off', enterKeyHint: 'enter', id: `taginput${uid}` });
  const chips = h('ul', { className: 'chips' });

  function render() {
    chips.replaceChildren(...tags.map((tag) => h('li', { className: 'chip' }, tag, h('button', {
      type: 'button', ariaLabel: `Remove tag ${tag}`,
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
      h('label', { htmlFor: input.id }, 'Tags (Enter or comma to add)'), chips, input, datalist),
    get value() { flush(); return [...tags]; },
    set value(next) { tags = [...next]; input.value = ''; render(); },
    setKnown(next) { known = next; render(); },
  };
}

const NEW = '\u0000new';

export function categoryPicker() {
  const select = h('select', {});
  const name = h('input', { type: 'text', autocomplete: 'off' });
  const nameField = field('New category name', name);
  const sync = () => {
    const isNew = select.value === NEW;
    nameField.hidden = !isNew;
    name.required = isNew;
  };
  select.addEventListener('change', () => { sync(); if (select.value === NEW) name.focus(); });
  return {
    element: h('div', {}, field('Category', select), nameField),
    fill(data, selected = INBOX) {
      options(select, [...sortedCategories(data), [NEW, '+ New category']], findCategory(data, selected) ?? INBOX);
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
// `onDisconnected` runs when the browser has lost its connection to the storage.
export async function mountAddForm(root, { store, url = '', title = '', onSaved, onDisconnected }) {
  const message = status();
  root.replaceChildren(message);
  say(message, 'Loading your list…');
  let data;
  try {
    ({ data } = await store.load());
  } catch (error) {
    if (error.name === 'NotConnectedError' && onDisconnected) return onDisconnected();
    say(message, error.message, true);
    root.append(h('button', { type: 'button', onclick: () => mountAddForm(root, { store, url, title, onSaved, onDisconnected }) }, 'Retry'));
    return;
  }

  const urlInput = h('input', { type: 'url', required: true, value: normalizeUrl(url) ?? url, spellcheck: false });
  const titleInput = h('input', { type: 'text', value: title, autocomplete: 'off' });
  const category = categoryPicker();
  const tags = tagInput();
  const note = h('textarea', { rows: 3 });
  const notice = h('p', { className: 'notice', role: 'status', hidden: true });
  const submit = h('button', { type: 'submit', className: 'primary' }, 'Save');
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
    submit.textContent = found ? 'Update' : 'Save';
    category.fill(data, found?.category);
    tags.value = found?.tags ?? [];
    note.value = found?.note ?? '';
    titleInput.value = found ? found.title : title;
    if (found) {
      notice.textContent = `Already saved in ${found.category}${found.archivedAt ? ' (archived)' : ''}. `
        + 'You can update its category, tags and note.';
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
      say(message, 'Saving…');
      try {
        const result = await store.commit((fresh) => {
          data = fresh;
          const link = target
            ? updateLink(fresh, target.id, { category: fields.category, tags: fields.tags, note: fields.note })
            : addLink(fresh, fields);
          return { message: `${target ? 'update' : 'add'}: ${link.title}`, result: link };
        });
        form.hidden = true;
        say(message, target ? 'Updated.' : 'Saved.');
        onSaved?.(result);
      } catch (error) {
        submit.disabled = false;
        if (error instanceof DuplicateError) {
          // Saved elsewhere while this form was open.
          checkDuplicate();
          say(message, '');
        } else {
          say(message, error.message, true);
        }
      }
    },
  },
  field('URL', urlInput), field('Title', titleInput), notice, category.element, tags.element, field('Note (optional)', note),
  h('div', { className: 'actions' }, submit));

  say(message, '');
  root.replaceChildren(form, message);
  checkDuplicate();
  titleInput.focus();
}

// One button per storage provider (spec §4.1). Must be clicked: connecting opens a popup.
export function connectChoices({ onConnected }) {
  const message = status();
  const buttons = Object.entries(PROVIDERS).map(([provider, { name }]) => h('button', {
    type: 'button',
    className: 'primary',
    onclick: async () => {
      for (const button of buttons) button.disabled = true;
      say(message, `Waiting for ${name}… Finish signing in in the window that opened.`);
      try {
        await connect(provider);
        say(message, `Connected to ${name}.`);
        onConnected?.(provider);
      } catch (error) {
        say(message, error.message, true);
      } finally {
        for (const button of buttons) button.disabled = false;
      }
    },
  }, name));
  return h('div', { className: 'connect' },
    h('p', {}, 'Your list is a file in your storage. We never see it.'),
    h('div', { className: 'actions' }, buttons),
    message);
}

// The connection panel (spec §4.1). `store` is null when this browser has no connection.
export async function mountSettings(root, { store, onChange }) {
  if (!store) {
    root.replaceChildren(h('p', {}, 'Choose where to keep your reading list.'), connectChoices({ onConnected: onChange }));
    return;
  }
  const who = h('p', {}, `Connected to ${store.name}.`);
  const message = status();
  const disconnectButton = h('button', {
    type: 'button',
    onclick: async () => {
      disconnectButton.disabled = true;
      say(message, 'Disconnecting…');
      await disconnect(store.provider);
      onChange?.();
    },
  }, 'Disconnect');
  root.replaceChildren(
    who,
    h('p', {}, 'Your list is ', h('code', {}, 'links.json'), ' in ',
      h('a', { href: store.folderUrl, target: '_blank', rel: 'noopener noreferrer' }, `the TrakTrak folder of your ${store.name}`),
      `. ${store.name} keeps its earlier versions: open the file's menu there and choose Version history.`),
    h('p', { className: 'hint' }, 'Disconnect forgets the connection in this browser and withdraws TrakTrak\'s access. Your list stays in your storage.'),
    h('div', { className: 'actions' }, disconnectButton),
    message,
  );
  try {
    const { name, email } = await store.account();
    who.textContent = `Connected to ${store.name} as ${[name, email && `(${email})`].filter(Boolean).join(' ')}.`;
  } catch (error) {
    if (error.name === 'NotConnectedError') onChange?.();
    else say(message, error.message, true);
  }
}
