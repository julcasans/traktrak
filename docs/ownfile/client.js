// What an app uses: the connection of this browser and the user's file, with one queue for writes.
import { readConfig } from './config.js';
import { createText } from './text.js';
import { createConnection } from './connection.js';
import { createStore, CHECK_AFTER } from './store.js';
import { createOutbox } from './outbox.js';
import { PROVIDERS } from './providers/index.js';
import { NotConnectedError } from './errors.js';

const MARGIN = 100; // a change is due just after CHECK_AFTER, never just before

function browserStorage(kind) {
  try { return globalThis[kind] ?? null; } catch { return null; } // blocked by the browser
}

// The second argument replaces the browser's own functions in tests.
export function createClient(options, given = {}) {
  const config = readConfig(options);
  const text = createText(config);
  const deps = {
    fetchFn: (...args) => fetch(...args),
    wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    clock: () => Date.now(),
    storage: browserStorage('localStorage'),
    session: browserStorage('sessionStorage'),
    ...given,
    text,
  };
  const connection = createConnection(config, deps);
  const outbox = createOutbox(config.appId, deps.storage, deps.clock);
  let cache = new Map(); // IDs found in the storage: they belong to one account
  let queue = Promise.resolve(); // writes and checks run one after another
  let busy = 0;
  let watcher = null;
  let timer;
  const connectionListeners = new Set();

  connection.onChange((provider) => {
    cache = new Map();
    for (const listener of connectionListeners) listener(provider);
  });

  function store() {
    const provider = connection.current();
    if (!provider) throw new NotConnectedError(text('not_connected'));
    return createStore(config, { provider, getToken: connection.tokensFor(provider) }, { ...deps, cache });
  }

  function enqueue(job) {
    busy++;
    const result = queue.then(job).finally(() => { busy--; });
    queue = result.catch(() => {});
    return result;
  }

  // The automatic check, only while the app is watching: a result nobody hears about is lost.
  function checkSoon(delay) {
    if (!watcher) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!connection.current()) return;
      enqueue(async () => {
        const { next, ...found } = await store().check();
        if (next !== null) checkSoon(next);
        if (found.repaired.length || found.failed.length) watcher?.(found);
      }).catch(() => { /* the next load checks again */ });
    }, delay + MARGIN);
  }

  return {
    // The providers to offer, in the order of the configuration.
    get providers() {
      return config.providers.map((id) => {
        const { name, revokes, manageUrl = null } = PROVIDERS[id];
        return { id, name, revokes, manageUrl, history: text(`history_${id}`) };
      });
    },
    // This browser's provider, or null; and its name.
    get provider() { return connection.current(); },
    get name() { return PROVIDERS[connection.current()]?.name ?? null; },
    // Whether a write or a check is on its way.
    get busy() { return busy > 0; },

    async connect(provider) {
      if (!config.providers.includes(provider)) throw new TypeError(`ownfile: unknown provider "${provider}"`);
      await connection.connect(provider);
      cache = new Map();
    },

    // Waits for the writes on their way. The changes still to be checked are this account's:
    // they are forgotten, so they can never be applied to another account's file.
    disconnect: () => enqueue(async () => {
      const provider = connection.current();
      if (!provider) return;
      clearTimeout(timer);
      await connection.disconnect(provider);
      outbox.clear(provider);
      cache = new Map();
    }),

    // Another tab connected or disconnected. Returns a function that stops listening.
    onConnectionChange(listener) {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },

    async load() {
      const { data } = await store().load();
      checkSoon(0);
      return { data };
    },

    save: (change) => enqueue(async () => {
      const saved = await store().save(change);
      checkSoon(CHECK_AFTER);
      return saved;
    }),

    // Checks each write by itself a little later, and calls back when a change that another
    // browser overwrote was saved again, or could not be. Returns a function that stops it.
    watch(callback) {
      watcher = callback;
      return () => { if (watcher === callback) { watcher = null; clearTimeout(timer); } };
    },

    // For a page that is about to close: waits, then makes sure that its writes are in the file.
    async confirm() {
      clearTimeout(timer);
      await deps.wait(CHECK_AFTER + MARGIN);
      const { data, repaired, failed } = await enqueue(() => store().check());
      return { data, repaired, failed };
    },

    account: async () => store().account(),
    folderUrl: async () => store().folderUrl(),
  };
}
