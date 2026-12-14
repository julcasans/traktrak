// Storage (user-storage-spec.md §3.2): links.json in the user's own storage.
// One adapter per provider reads the file with its version and writes it only if that version
// is still current. `load`, `commit` and `test` are the same for every provider.
import { emptyData, validateData, newId } from './core.js';
import { readConnection, accessToken } from './auth.js';

export const MAX_ATTEMPTS = 5;
export const WRITE_LOG = 100; // write IDs kept in the file (§3.2.1)
const FILE = 'links.json';

export class StorageError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}

const defaultDeps = {
  fetchFn: (...args) => fetch(...args),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// --- Dropbox ------------------------------------------------------------------------------
// App folder access: the app sees only Apps/TrakTrak, and paths are relative to it.

const DROPBOX_API = 'https://api.dropboxapi.com/2';
const DROPBOX_CONTENT = 'https://content.dropboxapi.com/2';
const DROPBOX_PATH = `/${FILE}`;

function createDropboxAdapter({ getToken }, { fetchFn }) {
  const name = 'Dropbox';

  // Dropbox answers 409 for "expected" errors and names them in error_summary.
  async function request(url, { headers = {}, ...options } = {}) {
    let response;
    for (const force of [false, true]) {
      const token = await getToken({ force });
      try {
        response = await fetchFn(url, {
          method: 'POST', cache: 'no-store', ...options, headers: { ...headers, Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StorageError('Dropbox could not be reached. Check your connection.', 0);
      }
      if (response.status !== 401) break; // 401: the access token expired early; renew it once
    }
    if (response.ok) return response;
    const body = await response.json().catch(() => ({}));
    const summary = String(body.error_summary ?? '');
    if (response.status === 409) return { conflictSummary: summary, status: 409 };
    throw new StorageError({
      401: 'Dropbox rejected the access. Disconnect and connect again in Settings.',
      429: 'Dropbox is busy. Try again in a moment.',
      507: 'Your Dropbox is full.',
    }[response.status] ?? `Dropbox error ${response.status}${summary ? `: ${summary}` : ''}`, response.status);
  }

  async function read() {
    const response = await request(`${DROPBOX_CONTENT}/files/download`, {
      headers: { 'Dropbox-API-Arg': JSON.stringify({ path: DROPBOX_PATH }) },
    });
    if (response.conflictSummary !== undefined) {
      if (response.conflictSummary.startsWith('path/not_found')) return { text: null, version: null };
      throw new StorageError(`Dropbox could not read ${FILE}: ${response.conflictSummary}`, 409);
    }
    // Content and its revision come in one response, so they always match.
    let rev;
    try { rev = JSON.parse(response.headers.get('Dropbox-API-Result')).rev; } catch { /* checked below */ }
    if (!rev) throw new StorageError('Dropbox did not say which version of the file it sent.', response.status);
    return { text: await response.text(), version: rev };
  }

  // Writes only over `version`; with no version, only if the file still does not exist.
  async function write(text, version) {
    const response = await request(`${DROPBOX_CONTENT}/files/upload`, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: DROPBOX_PATH,
          mode: version ? { '.tag': 'update', update: version } : { '.tag': 'add' },
          autorename: false,
          strict_conflict: true,
          mute: true,
        }),
      },
      body: text,
    });
    if (response.conflictSummary === undefined) return 'written';
    if (response.conflictSummary.startsWith('path/conflict')) return 'conflict';
    if (response.conflictSummary.startsWith('path/insufficient_space')) throw new StorageError('Your Dropbox is full.', 409);
    throw new StorageError(`Dropbox could not save ${FILE}: ${response.conflictSummary}`, 409);
  }

  async function account() {
    const body = await (await request(`${DROPBOX_API}/users/get_current_account`)).json();
    return { name: body.name?.display_name ?? '', email: body.email ?? '' };
  }

  return { name, read, write, account, folderUrl: 'https://www.dropbox.com/home/Apps/TrakTrak' };
}

const ADAPTERS = {
  dropbox: createDropboxAdapter,
};

// --- the shared protocol ------------------------------------------------------------------

// `connection` is { provider, getToken({ force }) }.
export function createStore(connection, deps = {}) {
  const { fetchFn, wait } = { ...defaultDeps, ...deps };
  const make = ADAPTERS[connection.provider];
  if (!make) throw new Error(`Unknown storage provider: ${connection.provider}`);
  const adapter = make(connection, { fetchFn });

  async function load() {
    const { text, version } = await adapter.read();
    if (text === null) return { data: emptyData(), version: null };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${FILE} in your ${adapter.name} is not valid JSON. Fix it or restore an earlier version there.`);
    }
    return { data: validateData(parsed), version };
  }

  // `apply(data)` mutates a fresh copy and may run more than once.
  // It returns { message, result }; a null message means there is nothing to write.
  async function commit(apply) {
    for (let attempt = 1; ; attempt++) {
      const { data, version } = await load();
      const { message, result } = apply(data);
      if (!message) return { data, result };
      // The write log (§3.2.1): this write's ID, after those of every write it builds on.
      data.writes = [...(Array.isArray(data.writes) ? data.writes : []), newId()].slice(-WRITE_LOG);
      if (await adapter.write(`${JSON.stringify(data, null, 2)}\n`, version) === 'written') return { data, result };
      if (attempt >= MAX_ATTEMPTS) {
        throw new Error(`Could not save: the list kept changing (${MAX_ATTEMPTS} attempts). Try again.`);
      }
      await wait(attempt * 300 + Math.random() * 200);
    }
  }

  return {
    load,
    commit,
    test: load,
    account: adapter.account,
    provider: connection.provider,
    name: adapter.name,
    folderUrl: adapter.folderUrl,
  };
}

// The store for this browser's connection, or null when it has none.
export function connectedStore(deps) {
  const connection = readConnection();
  if (!connection) return null;
  return createStore({ ...connection, getToken: (options) => accessToken(connection.provider, options) }, deps);
}
