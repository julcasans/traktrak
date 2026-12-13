import { importItems, allTags } from './shared/core.js';
import { createStore } from './shared/store.js';
import { h, tagInput, status, say } from './shared/ui.js';
import { readSettings } from './storage.js';
import { collectTabs, closeSaved } from './tabs.js';

const root = document.getElementById('root');
const params = new URLSearchParams(location.search);
const groupId = params.has('group') ? Number(params.get('group')) : null;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function start() {
  document.getElementById('heading').textContent = groupId === null ? 'Save all tabs' : 'Save this group';
  const settings = await readSettings();
  const message = status();
  if (!settings.token) {
    say(message, 'Add your access token in the extension’s Settings first.', true);
    root.replaceChildren(message);
    return;
  }
  const store = createStore(settings);
  const tags = tagInput();
  const submit = h('button', { type: 'submit', className: 'primary' }, 'Save tabs');
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const extra = tags.value;
      submit.disabled = true;
      say(message, 'Saving…');
      try {
        const items = await collectTabs(groupId);
        const { result } = await store.commit((data) => {
          const summary = importItems(data, items, extra);
          return { message: summary.saved ? `import: ${plural(summary.saved, 'link')}` : null, result: summary };
        });
        form.remove();
        report(items, result, message);
      } catch (error) {
        submit.disabled = false;
        say(message, `${error.message} No tabs were closed.`, true);
      }
    },
  }, tags.element, h('div', { className: 'actions' }, submit));
  root.replaceChildren(form, message);

  const count = (await collectTabs(groupId)).length;
  submit.textContent = `Save ${plural(count, 'tab')}`;
  submit.focus();
  // Suggestions are optional; saving still works if this fails.
  store.load().then(({ data }) => tags.setKnown(allTags(data))).catch(() => {});
}

// Reached only after the commit succeeded.
function report(items, { saved, skipped, ignored, listed }, message) {
  say(message, `Saved ${saved}, skipped ${plural(skipped, 'duplicate')}.`
    + (ignored ? ` ${plural(ignored, 'tab')} without a web address left alone.` : ''));
  if (!listed.length) return;
  const yes = h('button', {
    type: 'button', className: 'primary',
    onclick: async () => {
      yes.disabled = no.disabled = true;
      try {
        await closeSaved(items, listed);
        window.close();
      } catch (error) {
        say(message, `Your links are saved, but closing failed: ${error.message}`, true);
      }
    },
  }, 'Yes, close them');
  const no = h('button', { type: 'button', onclick: () => window.close() }, 'No, keep them open');
  root.append(h('h2', {}, 'Close saved tabs?'),
    h('p', { className: 'hint' }, `${plural(listed.length, 'tab')} now in your list, duplicates included.`),
    h('div', { className: 'actions' }, no, yes));
  yes.focus();
}

start();
