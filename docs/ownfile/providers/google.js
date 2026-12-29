// Scope drive.file: the app sees only the files it created, wherever the user moves them.
// The folder and the file are marked with an app property, so a move or rename does not lose them.
// Conditional write through the v2 API: read the etag first, then the content, and send the etag
// back in If-Match. v3 ignores If-Match, and If-Match: * would write unconditionally.
import { providerTools } from './shared.js';
import { newId } from '../ids.js';

const GOOGLE = 'https://www.googleapis.com';
const DRIVE_FOLDER = 'application/vnd.google-apps.folder';
const ETAG = /^(W\/)?"[^"*]+"$/;

export function createDriveAdapter(context) {
  const name = 'Google Drive';
  const { config, cache } = context;
  const { call, error, failure } = providerTools(name, context);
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
    if (reason === 'storageQuotaExceeded') return error('quota_full', response.status);
    if (/rateLimitExceeded/i.test(reason)) return failure(429);
    return failure(response.status, body.error?.message);
  }

  // Oldest first, so two browsers that both created one agree on which to keep.
  async function find(mark) {
    const query = new URLSearchParams({
      q: `appProperties has { key='${config.appId}' and value='${mark}' } and trashed = false`,
      spaces: 'drive', orderBy: 'createdTime', fields: 'files(id)', pageSize: '10',
    });
    return (await json(`${GOOGLE}/drive/v3/files?${query}`)).files ?? [];
  }

  const trash = (id) => call(`${GOOGLE}/drive/v3/files/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
  }).catch(() => {});

  // Creates with `create(metadata)`, then keeps the oldest of its kind: if another browser
  // created one at the same moment, ours goes to the trash. Returns [kept id, whether it is ours].
  async function createOnce(mark, create) {
    const made = await create({ appProperties: { [config.appId]: mark } });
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
        body: JSON.stringify({ name: config.folder, mimeType: DRIVE_FOLDER, ...extra }),
      })).id);
    }
    return ids.folder;
  }

  async function file() {
    // "No file" is not remembered: another browser may create it while this page is open.
    if (!ids.file) ids.file = (await find(config.driveFileMark))[0]?.id;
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
      if (!ETAG.test(etag ?? '')) throw error('no_version', meta.status);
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
      const boundary = `${config.appId}${newId()}`;
      const [kept, ours] = await createOnce(config.driveFileMark, async (extra) => (await json(
        `${GOOGLE}/upload/drive/v3/files?uploadType=multipart&fields=id`, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: [
            `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '',
            JSON.stringify({ name: config.file, parents: [parent], mimeType: 'application/json', ...extra }),
            `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', text, `--${boundary}--`, '',
          ].join('\r\n'),
        },
      )).id);
      ids.file = kept;
      return ours ? 'written' : 'conflict';
    }
    if (!ETAG.test(version)) throw error('invalid_version', 0);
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
