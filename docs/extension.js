// The page's side of the Chrome extension (user-storage-spec.md §7). The extension collects the
// tabs and opens import.html?ext=<extension id>&batch=<batch id>; the page asks it for the batch,
// saves it, and asks it to close the tabs that are now in the list. A single page comes the same
// way, to add.html?ext=…&batch=…. The extension answers only this origin (its manifest's
// externally_connectable) and holds no credentials.

import { tr } from './i18n.js';

const EXTENSION_ID = /^[a-p]{32}$/; // how Chrome writes extension IDs
const BATCH_ID = /^[0-9a-f-]{36}$/; // crypto.randomUUID()
export const MAX_TABS = 2000;
const SCOPES = ['selected', 'group', 'all'];

export class ExtensionError extends Error {
  constructor(message, code = '') {
    super(message);
    this.name = 'ExtensionError';
    this.code = code;
  }
}

// `params` are the page's search parameters. Null when the page was not opened by the extension
// or the browser cannot talk to extensions (Safari, Firefox).
export function extensionLink(params, runtime = globalThis.chrome?.runtime) {
  const ext = params.get('ext') ?? '';
  const batch = params.get('batch') ?? '';
  if (!EXTENSION_ID.test(ext) || !BATCH_ID.test(batch) || typeof runtime?.sendMessage !== 'function') return null;

  const ask = (message) => new Promise((resolve, reject) => {
    runtime.sendMessage(ext, { ...message, batch }, (reply) => {
      if (runtime.lastError || !reply) {
        reject(new ExtensionError(tr('The TrakTrak extension did not answer. Check that it is installed and turned on, then start again from it.'), 'silent'));
      } else if (reply.error) {
        reject(new ExtensionError(reply.error === 'gone'
          ? tr('These tabs are no longer waiting to be saved: they were saved already, or it has been more than an hour. Start again from the extension.')
          : reply.error, reply.error));
      } else {
        resolve(reply);
      }
    });
  });

  return {
    // { items: [{ key, url, title, category }], scope: "selected" | "group" | "all" }
    async batch() {
      const reply = await ask({ type: 'batch' });
      return { items: cleanItems(reply.items), scope: SCOPES.includes(reply.scope) ? reply.scope : 'all' };
    },
    // The one page of add.html: { url, title, note }.
    async page() {
      const { items } = await ask({ type: 'batch' });
      const [item] = cleanItems(items);
      if (!item) throw new ExtensionError(tr('The extension sent no page to save.'));
      const note = items.find((i) => i?.key === item.key)?.note;
      return { url: item.url, title: item.title, note: typeof note === 'string' ? note : '' };
    },
    // Closes the listed tabs that still show the page that was saved. Returns how many it closed.
    async close(listed) {
      return (await ask({ type: 'close', listed })).closed ?? 0;
    },
    // Nothing is closed; the extension forgets the batch.
    keep: () => ask({ type: 'keep' }).catch(() => {}),
  };
}

// The extension is trusted to send tabs, but only plain values of the expected kinds get through.
export function cleanItems(items) {
  if (!Array.isArray(items)) throw new ExtensionError(tr('The extension sent something that is not a list of tabs.'));
  if (items.length > MAX_TABS) throw new ExtensionError(tr('That is more than {max} tabs. Save fewer at a time.', { max: MAX_TABS }));
  return items
    .filter((i) => i && Number.isInteger(i.key) && typeof i.url === 'string')
    .map((i) => ({ key: i.key, url: i.url, title: String(i.title ?? ''), category: String(i.category ?? '') }));
}
