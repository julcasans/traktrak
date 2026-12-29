// Changes this browser wrote and has not yet seen in the file: [{ id, provider, change, state, at }].
// `state` is "pending" until the write succeeds, then "written".
const KEEP = 30 * 24 * 3600_000; // changes older than this are forgotten

export function createOutbox(appId, storage, clock) {
  const KEY = `${appId}.outbox`;
  const all = () => {
    try {
      const saved = JSON.parse(storage?.getItem(KEY) ?? '[]');
      return Array.isArray(saved) ? saved.filter((e) => e?.id && clock() - e.at < KEEP) : [];
    } catch {
      return [];
    }
  };
  const keep = (entries) => {
    try {
      if (entries.length) storage?.setItem(KEY, JSON.stringify(entries));
      else storage?.removeItem(KEY);
    } catch { /* storage full or blocked: the change is still written, only without the repair */ }
  };
  return {
    all,
    put: (entry) => keep([...all().filter((e) => e.id !== entry.id), entry]),
    mark: (id, fields) => keep(all().map((e) => (e.id === id ? { ...e, ...fields } : e))),
    remove: (id) => keep(all().filter((e) => e.id !== id)),
    clear: (provider) => keep(all().filter((e) => e.provider !== provider)),
  };
}
