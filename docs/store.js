// Storage (user-storage-spec.md §3.2): links.json in the user's own storage.
// One adapter per provider reads the file with its version and writes it only if that version
// is still current. `load`, `save`, `check` and `test` are the same for every provider.
//
// Drive and OneDrive honour the conditional write in practice but do not document it, so every
// write also goes through the write log and the outbox (§3.2.1): `save` records the change in
// this browser before writing it, and `check` reads the file later and applies the change again
// if another browser overwrote it.
import { emptyData, validateData, newId } from './core.js';
import { applyChange } from './changes.js';
import { readConnection, accessToken } from './auth.js';
import { tr } from './i18n.js';

export const MAX_ATTEMPTS = 5;
export const WRITE_LOG = 100; // write IDs kept in the file (§3.2.1)
export const CHECK_AFTER = 2000; // how long after a write the page reads the file again
const STUCK = 2 * 60_000; // a write that never reported back (the tab closed): check it anyway
const KEEP = 30 * 24 * 3600_000; // the outbox forgets changes older than this
const OUTBOX_KEY = 'traktrak.outbox';
const FILE = 'links.json';
const FOLDER = 'TrakTrak';

export class StorageError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}

function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

const defaultDeps = {
  fetchFn: (...args) => fetch(...args),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  clock: () => Date.now(),
  cache: new Map(), // provider → IDs found in its storage, kept while the page is open
};

// --- shared by the adapters -----------------------------------------------------------------

// fetch with the access token. A 401 means the token expired early: renew it once and repeat.
function authorized(name, getToken, fetchFn) {
  return async (url, { headers = {}, ...options } = {}) => {
    let response;
    for (const force of [false, true]) {
      const token = await getToken({ force });
      try {
        response = await fetchFn(url, {
          cache: 'no-store', ...options, headers: { ...headers, Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StorageError(tr('{name} could not be reached. Check your connection.', { name }), 0);
      }
      if (response.status !== 401) break;
    }
    return response;
  };
}

function failure(name, status, detail = '') {
  return new StorageError({
    401: tr('{name} rejected the access. Disconnect and connect again in Settings.', { name }),
    429: tr('{name} is busy. Try again in a moment.', { name }),
    503: tr('{name} is busy. Try again in a moment.', { name }),
    507: tr('Your {name} is full.', { name }),
  }[status] ?? `${tr('{name} error {status}', { name, status })}${detail ? `: ${detail}` : ''}`, status);
}

const errorDetail = async (response) => {
  const body = await response.json().catch(() => ({}));
  return body.error?.message ?? body.error_summary ?? body.error?.code ?? '';
};

// --- Dropbox ------------------------------------------------------------------------------
// App folder access: the app sees only Apps/TrakTrak, and paths are relative to it.

const DROPBOX_API = 'https://api.dropboxapi.com/2';
const DROPBOX_CONTENT = 'https://content.dropboxapi.com/2';
const DROPBOX_PATH = `/${FILE}`;

function createDropboxAdapter({ getToken }, { fetchFn }) {
  const name = 'Dropbox';
  const call = authorized(name, getToken, fetchFn);

  // Dropbox answers 409 for "expected" errors and names them in error_summary.
  async function request(url, options) {
    const response = await call(url, { method: 'POST', ...options });
    if (response.ok) return response;
    const body = await response.json().catch(() => ({}));
    const summary = String(body.error_summary ?? '');
    if (response.status === 409) return { conflictSummary: summary, status: 409 };
    throw failure(name, response.status, summary);
  }

  async function read() {
    const response = await request(`${DROPBOX_CONTENT}/files/download`, {
      headers: { 'Dropbox-API-Arg': JSON.stringify({ path: DROPBOX_PATH }) },
    });
    if (response.conflictSummary !== undefined) {
      if (response.conflictSummary.startsWith('path/not_found')) return { text: null, version: null };
      throw new StorageError(tr('{name} could not read {file}: {reason}', { name, file: FILE, reason: response.conflictSummary }), 409);
    }
    // Content and its revision come in one response, so they always match.
    let rev;
    try { rev = JSON.parse(response.headers.get('Dropbox-API-Result')).rev; } catch { /* checked below */ }
    if (!rev) throw new StorageError(tr('{name} did not say which version of the file it sent.', { name }), response.status);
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
    if (response.conflictSummary.startsWith('path/insufficient_space')) throw new StorageError(tr('Your {name} is full.', { name }), 409);
    throw new StorageError(tr('{name} could not save {file}: {reason}', { name, file: FILE, reason: response.conflictSummary }), 409);
  }

  async function account() {
    const body = await (await request(`${DROPBOX_API}/users/get_current_account`)).json();
    return { name: body.name?.display_name ?? '', email: body.email ?? '' };
  }

  return { name, read, write, account, folderUrl: async () => 'https://www.dropbox.com/home/Apps/TrakTrak' };
}

// --- Google Drive ---------------------------------------------------------------------------
// Scope drive.file: the app sees only the files it created, wherever the user moves them.
// The folder and the file are marked with an app property, so a move or rename does not lose them.
// Conditional write through the v2 API (§3.2): read the etag first, then the content, and send
// the etag back in If-Match. v3 ignores If-Match, and If-Match: * would write unconditionally.

const GOOGLE = 'https://www.googleapis.com';
const DRIVE_FOLDER = 'application/vnd.google-apps.folder';
const MARK = (value) => `appProperties has { key='traktrak' and value='${value}' } and trashed = false`;
const ETAG = /^(W\/)?"[^"*]+"$/;

function createDriveAdapter({ getToken }, { fetchFn, cache }) {
  const name = 'Google Drive';
  const call = authorized(name, getToken, fetchFn);
  if (!cache.has('google')) cache.set('google', {});
  const ids = cache.get('google'); // { folder, file }
  const forget = () => { ids.folder = undefined; ids.file = undefined; };

  async function json(url, options) {
    const response = await call(url, options);
    if (!response.ok) throw await driveFailure(response);
    return response.json();
  }

  async function driveFailure(response) {
    const body = await response.json().catch(() => ({}));
    const reason = body.error?.errors?.[0]?.reason ?? '';
    if (reason === 'storageQuotaExceeded') return new StorageError(tr('Your {name} is full.', { name }), response.status);
    if (/rateLimitExceeded/.test(reason)) return failure(name, 429);
    return failure(name, response.status, body.error?.message);
  }

  // Oldest first, so two browsers that both created one agree on which to keep.
  async function find(mark) {
    const query = new URLSearchParams({
      q: MARK(mark), spaces: 'drive', orderBy: 'createdTime', fields: 'files(id)', pageSize: '10',
    });
    return (await json(`${GOOGLE}/drive/v3/files?${query}`)).files ?? [];
  }

  const trash = (id) => call(`${GOOGLE}/drive/v3/files/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
  }).catch(() => {});

  // Creates with `create(metadata)`, then keeps the oldest of its kind: if another browser
  // created one at the same moment, ours goes to the trash. Returns [kept id, whether it is ours].
  async function createOnce(mark, create) {
    const made = await create({ appProperties: { traktrak: mark } });
    const [oldest] = await find(mark);
    if (oldest && oldest.id !== made) {
      await trash(made);
      return [oldest.id, false];
    }
    return [made, true];
  }

  async function folder() {
    if (ids.folder) return ids.folder;
    [ids.folder] = (await find('folder')).map((f) => f.id);
    if (!ids.folder) {
      [ids.folder] = await createOnce('folder', async (extra) => (await json(`${GOOGLE}/drive/v3/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER, mimeType: DRIVE_FOLDER, ...extra }),
      })).id);
    }
    return ids.folder;
  }

  async function file() {
    if (ids.file === undefined) ids.file = (await find('list'))[0]?.id ?? null;
    return ids.file;
  }

  async function read() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = await file();
      if (!id) return { text: null, version: null };
      // The version first, then the content: a write in between causes a false conflict
      // (one more attempt), never a lost change.
      const meta = await call(`${GOOGLE}/drive/v2/files/${id}?fields=etag,labels/trashed`);
      if (meta.status === 404) { forget(); continue; }
      if (!meta.ok) throw await driveFailure(meta);
      const { etag, labels } = await meta.json();
      if (labels?.trashed) { forget(); continue; }
      if (!ETAG.test(etag ?? '')) throw new StorageError(tr('{name} did not say which version of the file it has.', { name }), meta.status);
      const content = await call(`${GOOGLE}/drive/v3/files/${id}?alt=media`);
      if (content.status === 404) { forget(); continue; }
      if (!content.ok) throw await driveFailure(content);
      return { text: await content.text(), version: etag };
    }
    return { text: null, version: null };
  }

  async function write(text, version) {
    if (!version) {
      // One request with the metadata and the content, so nobody can read an empty file.
      const parent = await folder();
      const boundary = `traktrak${newId()}`;
      const [kept, ours] = await createOnce('list', async (extra) => (await json(
        `${GOOGLE}/upload/drive/v3/files?uploadType=multipart&fields=id`, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: [
            `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '',
            JSON.stringify({ name: FILE, parents: [parent], mimeType: 'application/json', ...extra }),
            `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', text, `--${boundary}--`, '',
          ].join('\r\n'),
        },
      )).id);
      ids.file = kept;
      return ours ? 'written' : 'conflict';
    }
    if (!ETAG.test(version)) throw new StorageError(tr('Refusing to write without a valid version of the file.'), 0);
    const response = await call(`${GOOGLE}/upload/drive/v2/files/${ids.file}?uploadType=media&fields=etag`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'If-Match': version },
      body: text,
    });
    if (response.status === 412) return 'conflict';
    if (response.status === 404) { forget(); return 'conflict'; }
    if (!response.ok) throw await driveFailure(response);
    return 'written';
  }

  async function account() {
    const { user } = await json(`${GOOGLE}/drive/v3/about?fields=user(displayName,emailAddress)`);
    return { name: user?.displayName ?? '', email: user?.emailAddress ?? '' };
  }

  async function folderUrl() {
    const [found] = ids.folder ? [{ id: ids.folder }] : await find('folder');
    return found ? `https://drive.google.com/drive/folders/${found.id}` : 'https://drive.google.com/drive/my-drive';
  }

  return { name, read, write, account, folderUrl };
}

// --- OneDrive -------------------------------------------------------------------------------
// Scope Files.ReadWrite.AppFolder: the app sees only Apps/TrakTrak. Conditional write with
// If-Match on PUT …/content, as the spike tested it (§12): undocumented, so the write log stays.

const GRAPH = 'https://graph.microsoft.com/v1.0/me';
const APPROOT = `${GRAPH}/drive/special/approot`;

function createOneDriveAdapter({ getToken }, { fetchFn, cache }) {
  const name = 'OneDrive';
  const call = authorized(name, getToken, fetchFn);
  if (!cache.has('onedrive')) cache.set('onedrive', {});
  const ids = cache.get('onedrive'); // { file }

  async function graphFailure(response) {
    const detail = await errorDetail(response);
    if (response.status === 403 && /quota/i.test(detail)) return new StorageError(tr('Your {name} is full.', { name }), 403);
    return failure(name, response.status, detail);
  }

  async function read() {
    for (let attempt = 0; attempt < 2; attempt++) {
      // The version first, then the content (as for Drive).
      const meta = await call(`${APPROOT}:/${FILE}?$select=id,eTag`);
      if (meta.status === 404) return { text: null, version: null };
      if (!meta.ok) throw await graphFailure(meta);
      const { id, eTag } = await meta.json();
      if (!id || !eTag) throw new StorageError(tr('{name} did not say which version of the file it has.', { name }), meta.status);
      const content = await call(`${GRAPH}/drive/items/${id}/content`);
      if (content.status === 404) continue; // deleted in between
      if (!content.ok) throw await graphFailure(content);
      ids.file = id;
      return { text: await content.text(), version: eTag };
    }
    return { text: null, version: null };
  }

  async function write(text, version) {
    const response = version
      ? await call(`${GRAPH}/drive/items/${ids.file}/content`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': version }, body: text,
      })
      // Only if the file still does not exist.
      : await call(`${APPROOT}:/${FILE}:/content?@microsoft.graph.conflictBehavior=fail`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text,
      });
    if (response.status === 412 || response.status === 409 || response.status === 404) return 'conflict';
    if (!response.ok) throw await graphFailure(response);
    return 'written';
  }

  async function account() {
    const response = await call(`${GRAPH}?$select=displayName,mail,userPrincipalName`);
    if (!response.ok) throw await graphFailure(response);
    const body = await response.json();
    return { name: body.displayName ?? '', email: body.mail ?? body.userPrincipalName ?? '' };
  }

  async function folderUrl() {
    const response = await call(`${APPROOT}?$select=webUrl`);
    return response.ok ? (await response.json()).webUrl : 'https://onedrive.live.com/';
  }

  return { name, read, write, account, folderUrl };
}

const ADAPTERS = {
  google: createDriveAdapter,
  onedrive: createOneDriveAdapter,
  dropbox: createDropboxAdapter,
};

// --- the outbox (§3.2.1) ------------------------------------------------------------------
// Changes this browser wrote and has not yet seen in the file: [{ id, provider, change, state, at }].
// `state` is "pending" until the write succeeds, then "written".

function createOutbox(storage, clock) {
  const all = () => {
    try {
      const saved = JSON.parse(storage?.getItem(OUTBOX_KEY) ?? '[]');
      return Array.isArray(saved) ? saved.filter((e) => e?.id && clock() - e.at < KEEP) : [];
    } catch {
      return [];
    }
  };
  const keep = (entries) => {
    try {
      if (entries.length) storage?.setItem(OUTBOX_KEY, JSON.stringify(entries));
      else storage?.removeItem(OUTBOX_KEY);
    } catch { /* storage full or blocked: the change is still written, only without the repair */ }
  };
  return {
    all,
    put: (entry) => keep([...all().filter((e) => e.id !== entry.id), entry]),
    mark: (id, fields) => keep(all().map((e) => (e.id === id ? { ...e, ...fields } : e))),
    remove: (id) => keep(all().filter((e) => e.id !== id)),
  };
}

// --- the shared protocol ------------------------------------------------------------------

// `connection` is { provider, getToken({ force }) }.
export function createStore(connection, deps = {}) {
  const { fetchFn, wait, clock, cache } = { ...defaultDeps, ...deps };
  const storage = 'storage' in deps ? deps.storage : browserStorage();
  const make = Object.hasOwn(ADAPTERS, connection.provider) ? ADAPTERS[connection.provider] : null;
  if (!make) throw new Error(`Unknown storage provider: ${connection.provider}`);
  const adapter = make(connection, { fetchFn, cache });
  const { provider } = connection;
  const outbox = createOutbox(storage, clock);

  async function load() {
    const { text, version } = await adapter.read();
    if (text === null) return { data: emptyData(), version: null };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(tr('{file} in your {name} is not valid JSON. Fix it or restore an earlier version there.', { file: FILE, name: adapter.name }));
    }
    return { data: validateData(parsed), version };
  }

  // `apply(data)` mutates a fresh copy and may run more than once; it returns the result.
  // If it changes nothing, nothing is written. `writeId` goes to the end of the write log.
  async function commit(apply, { writeId = newId() } = {}) {
    for (let attempt = 1; ; attempt++) {
      const { data, version } = await load();
      const before = JSON.stringify(data);
      const result = apply(data);
      if (JSON.stringify(data) === before) return { data, result, written: false };
      // The write log: this write's ID, after those of every write it builds on.
      const log = Array.isArray(data.writes) ? data.writes.filter((id) => id !== writeId) : [];
      data.writes = [...log, writeId].slice(-WRITE_LOG);
      if (await adapter.write(`${JSON.stringify(data, null, 2)}\n`, version) === 'written') {
        return { data, result, written: true };
      }
      if (attempt >= MAX_ATTEMPTS) {
        throw new StorageError(tr('Could not save: the list kept changing ({n} attempts). Try again.', { n: MAX_ATTEMPTS }), 409);
      }
      await wait(attempt * 300 + Math.random() * 200);
    }
  }

  // An error from the change itself (not from the storage) is marked `inChange`.
  const applying = (change, options) => (data) => {
    try {
      return applyChange(data, change, options);
    } catch (error) {
      error.inChange = true;
      throw error;
    }
  };

  // Writes a change (a description, see changes.js) and keeps it in the outbox until `check`
  // finds it in the file. Returns { data, result }.
  async function save(change) {
    const id = newId();
    outbox.put({ id, provider, change, state: 'pending', at: clock() });
    try {
      const { data, result, written } = await commit(applying(change), { writeId: id });
      if (written) outbox.mark(id, { state: 'written', at: clock() });
      else outbox.remove(id);
      return { data, result };
    } catch (error) {
      // The user is told it failed, so it must not come back later.
      outbox.remove(id);
      throw error;
    }
  }

  // Reads the file and looks for every change of this browser that is due (§3.2.1 step 3).
  // A change missing from the write log was overwritten: it is applied again, under its own ID.
  // Returns { data (null if nothing was read), repaired: [change], failed: [{ change, message }],
  // next: ms until the next change is due, or null }.
  async function check() {
    const now = clock();
    const mine = outbox.all().filter((e) => e.provider === provider);
    const isDue = (e) => now - e.at >= (e.state === 'written' ? CHECK_AFTER : STUCK);
    const due = mine.filter(isDue);
    const later = mine.filter((e) => !isDue(e)).map((e) => e.at + (e.state === 'written' ? CHECK_AFTER : STUCK) - now);
    const next = later.length ? Math.max(0, Math.min(...later)) : null;
    const out = { data: null, repaired: [], failed: [], next };
    if (!due.length) return out;
    ({ data: out.data } = await load());
    for (const entry of due) {
      if (out.data.writes?.includes(entry.id)) {
        outbox.remove(entry.id);
        continue;
      }
      try {
        const { data, written } = await commit(applying(entry.change, { repair: true }), { writeId: entry.id });
        out.data = data;
        outbox.remove(entry.id);
        if (written) out.repaired.push(entry.change);
      } catch (error) {
        if (!error.inChange) throw error; // the storage failed: try again on the next check
        outbox.remove(entry.id);
        out.failed.push({ change: entry.change, message: error.message });
      }
    }
    return out;
  }

  return {
    load,
    commit,
    save,
    check,
    test: load,
    account: adapter.account,
    folderUrl: adapter.folderUrl,
    provider,
    name: adapter.name,
  };
}

// The store for this browser's connection, or null when it has none.
export function connectedStore(deps) {
  const connection = readConnection();
  if (!connection) return null;
  return createStore({ ...connection, getToken: (options) => accessToken(connection.provider, options) }, deps);
}
