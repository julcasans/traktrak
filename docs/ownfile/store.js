// One JSON file in the user's own storage. The provider's adapter reads the file with its version
// and writes it only if that version is still current.
//
// Drive and OneDrive honour the conditional write in practice but do not document it, so every
// write also goes through a write log (in the file) and an outbox (in this browser): `save`
// records the change before writing it, and `check` reads the file later and applies the change
// again if another browser overwrote it.
import { PROVIDERS } from './providers/index.js';
import { StorageError } from './errors.js';
import { createOutbox } from './outbox.js';
import { newId } from './ids.js';

export const MAX_ATTEMPTS = 5;
export const WRITE_LOG = 100; // write IDs kept in the file
export const CHECK_AFTER = 2000; // how long after a write the file is read again
const STUCK = 2 * 60_000; // a write that never reported back (the tab closed): check it anyway

// `connection` is { provider, getToken({ force }) }.
// `deps` is { fetchFn, wait, clock, cache, storage, text }.
export function createStore(config, connection, deps) {
  const { wait, clock, storage, text } = deps;
  const { provider } = connection;
  const adapter = PROVIDERS[provider].create({ ...deps, getToken: connection.getToken, config });
  const outbox = createOutbox(config.appId, storage, clock);

  async function load() {
    const { text: content, version } = await adapter.read();
    if (content === null) return { data: config.empty(), version: null };
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new StorageError('invalid_json', text('invalid_json', { file: config.file, name: adapter.name }));
    }
    const writes = parsed?.writes;
    const data = config.validate(parsed) ?? parsed;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new StorageError('invalid_json', text('invalid_json', { file: config.file, name: adapter.name }));
    }
    // The write log belongs to this package: it stays even if `validate` returned a clean copy.
    if (Array.isArray(writes)) data.writes = writes;
    return { data, version };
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
      if (attempt >= MAX_ATTEMPTS) throw new StorageError('conflict', text('conflict', { n: MAX_ATTEMPTS }), 409);
      await wait(attempt * 300 + Math.random() * 200);
    }
  }

  // An error from the change itself (not from the storage) is marked `inChange`.
  const applying = (change, repair) => (data) => {
    try {
      return config.applyChange(data, change, { repair });
    } catch (error) {
      error.inChange = true;
      throw error;
    }
  };

  // Writes a change and keeps it in the outbox until `check` finds it in the file.
  async function save(change) {
    const id = newId();
    outbox.put({ id, provider, change, state: 'pending', at: clock() });
    try {
      const { data, result, written } = await commit(applying(change, false), { writeId: id });
      if (written) outbox.mark(id, { state: 'written', at: clock() });
      else outbox.remove(id);
      return { data, result };
    } catch (error) {
      // The user is told it failed, so it must not come back later.
      outbox.remove(id);
      throw error;
    }
  }

  // Reads the file and looks for every change of this browser that is due. A change missing from
  // the write log was overwritten: it is applied again, under its own ID.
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
        const { data, written } = await commit(applying(entry.change, true), { writeId: entry.id });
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

  return { provider, name: adapter.name, load, commit, save, check, account: adapter.account, folderUrl: adapter.folderUrl };
}
