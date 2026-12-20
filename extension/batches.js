// Tabs waiting for the page to save them (user-storage-spec.md §7). They live in
// chrome.storage.session, because the service worker may stop between the click and the page's
// request; the browser forgets them when it quits.
const KEY = 'batches';
export const KEEP = 60 * 60_000;

async function all(now) {
  const { [KEY]: saved = {} } = await chrome.storage.session.get(KEY);
  return Object.fromEntries(Object.entries(saved).filter(([, b]) => now - b.at < KEEP));
}

// `items` from collectTabs, or the one page of page.js. `scope` is "page", "selected", "group" or
// "all". Returns the batch ID.
export async function putBatch(items, scope, now = Date.now()) {
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ [KEY]: { ...(await all(now)), [id]: { items, scope, at: now } } });
  return id;
}

export async function getBatch(id, now = Date.now()) {
  const batches = await all(now);
  return typeof id === 'string' && Object.hasOwn(batches, id) ? batches[id] : null;
}

export async function dropBatch(id, now = Date.now()) {
  const { [id]: _, ...rest } = await all(now);
  await chrome.storage.session.set({ [KEY]: rest });
}
