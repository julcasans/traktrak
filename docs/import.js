// Saves tabs sent by the Chrome extension (user-storage-spec.md §7): one write for the whole
// batch, duplicates skipped. Tabs are closed only after the write succeeded and the check after
// writing found it in the file (spec.md D12: a failure never loses tabs).
import { allTags, newId, now } from './core.js';
import { connectedStore, CHECK_AFTER } from './store.js';
import { h, tagInput, status, say, connectChoices } from './ui.js';
import { extensionLink } from './extension.js';

const root = document.getElementById('root');
const heading = document.getElementById('heading');
const extension = extensionLink(new URLSearchParams(location.search));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const listLink = () => h('p', {}, h('a', { href: './' }, 'Open your reading list'));

function fail(text) {
  const message = status();
  say(message, text, true);
  root.replaceChildren(message, listLink());
}

async function start() {
  if (!extension) {
    fail('This page saves tabs sent by the TrakTrak extension for Chrome. Open it from the extension’s button.');
    return;
  }
  const store = connectedStore();
  if (!store) {
    root.replaceChildren(h('p', {}, 'Connect your storage first. Your tabs wait in the extension meanwhile.'),
      connectChoices({ onConnected: start }));
    return;
  }
  let batch;
  try {
    batch = await extension.batch();
  } catch (error) {
    fail(error.message);
    return;
  }
  showForm(store, batch);
}

function showForm(store, { items, scope }) {
  heading.textContent = { selected: 'Save selected tabs', group: 'Save this group' }[scope] ?? 'Save all tabs';
  const message = status();
  const tags = tagInput();
  const submit = h('button', { type: 'submit', className: 'primary' }, `Save ${plural(items.length, 'tab')}`);
  const preview = h('details', { className: 'tabs' },
    h('summary', {}, `Show the ${plural(items.length, 'tab')}`),
    h('ul', {}, items.map((i) => h('li', {}, i.title || i.url, h('span', { className: 'hint' }, ` · ${i.category}`)))));
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      say(message, 'Saving…');
      // IDs and dates are fixed here, so the outbox can apply the same change again (§3.2.1).
      const at = now();
      const change = { op: 'import', items: items.map((i) => ({ ...i, id: newId(), addedAt: at })), tags: tags.value };
      try {
        const { result } = await store.save(change);
        form.remove();
        report(store, result, message);
      } catch (error) {
        if (error.name === 'NotConnectedError') { start(); return; }
        submit.disabled = false;
        say(message, `${error.message} No tabs were closed.`, true);
      }
    },
  }, preview, tags.element, h('div', { className: 'actions' }, submit));
  root.replaceChildren(form, message);
  submit.focus();
  if (!items.length) {
    submit.disabled = true;
    say(message, 'There are no tabs to save.', true);
  }
  // Suggestions are optional; saving still works if this fails.
  store.load().then(({ data }) => tags.setKnown(allTags(data))).catch(() => {});
}

// The check after writing (§3.2.1): if another browser overwrote the import meanwhile, it is
// saved again before any tab is closed.
async function confirm(store) {
  await new Promise((resolve) => setTimeout(resolve, CHECK_AFTER + 100));
  const { failed } = await store.check();
  if (failed.length) throw new Error(`Another browser changed your list at the same time: ${failed[0].message}`);
}

// Reached only after the write succeeded.
function report(store, { saved, skipped, ignored, listed }, message) {
  say(message, `Saved ${saved}, skipped ${plural(skipped, 'duplicate')}.`
    + (ignored ? ` ${plural(ignored, 'tab')} without a web address left alone.` : ''));
  let confirmed = confirm(store);
  confirmed.catch(() => {}); // reported when the user chooses to close
  if (!listed.length) {
    extension.keep();
    root.append(listLink());
    return;
  }
  const done = (text) => {
    question.remove();
    say(message, text);
    root.append(listLink());
  };
  const yes = h('button', {
    type: 'button', className: 'primary',
    onclick: async () => {
      yes.disabled = no.disabled = true;
      say(message, 'Making sure your links are in the file…');
      try {
        await confirmed;
      } catch (error) {
        confirmed = confirm(store); // try again on the next click
        confirmed.catch(() => {});
        yes.disabled = no.disabled = false;
        say(message, `${error.message} No tabs were closed.`, true);
        return;
      }
      try {
        const closed = await extension.close(listed);
        done(`Saved, and closed ${plural(closed, 'tab')}.`);
      } catch (error) {
        yes.disabled = no.disabled = false;
        say(message, `Your links are saved, but closing failed: ${error.message}`, true);
      }
    },
  }, 'Yes, close them');
  const no = h('button', {
    type: 'button',
    onclick: () => { extension.keep(); done('Saved. Your tabs stay open.'); },
  }, 'No, keep them open');
  const question = h('section', {},
    h('h2', {}, 'Close saved tabs?'),
    h('p', { className: 'hint' }, `${plural(listed.length, 'tab')} now in your list, duplicates included. Tabs you moved to another page stay open.`),
    h('div', { className: 'actions' }, no, yes));
  root.append(question);
  yes.focus();
}

// Never run inside a frame, so another page cannot trick a click on Save.
if (window.top === window) start();
