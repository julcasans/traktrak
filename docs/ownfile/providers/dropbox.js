// App folder access: the app sees only Apps/<name of the Dropbox app>, and paths are relative to it.
import { providerTools } from './shared.js';

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';
// The arguments travel in a header, which takes only ASCII.
const headerJson = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function createDropboxAdapter(context) {
  const name = 'Dropbox';
  const { config } = context;
  const { call, error, failure } = providerTools(name, context);
  const path = `/${config.file}`;

  // Dropbox answers 409 for "expected" errors and names them in error_summary.
  async function request(url, options) {
    const response = await call(url, { method: 'POST', ...options });
    if (response.ok) return response;
    const body = await response.json().catch(() => ({}));
    const summary = String(body.error_summary ?? '');
    if (response.status === 409) return { conflictSummary: summary, status: 409 };
    throw failure(response.status, summary);
  }

  async function read() {
    const response = await request(`${CONTENT}/files/download`, { headers: { 'Dropbox-API-Arg': headerJson({ path }) } });
    if (response.conflictSummary !== undefined) {
      if (response.conflictSummary.startsWith('path/not_found')) return { text: null, version: null };
      throw error('read_failed', 409, { reason: response.conflictSummary });
    }
    // Content and its revision come in one response, so they always match.
    let rev;
    try { rev = JSON.parse(response.headers.get('Dropbox-API-Result')).rev; } catch { /* checked below */ }
    if (!rev) throw error('no_version', response.status);
    return { text: await response.text(), version: rev };
  }

  // Writes only over `version`; with no version, only if the file still does not exist.
  async function write(text, version) {
    const response = await request(`${CONTENT}/files/upload`, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': headerJson({
          path,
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
    if (response.conflictSummary.startsWith('path/insufficient_space')) throw error('quota_full', 409);
    throw error('write_failed', 409, { reason: response.conflictSummary });
  }

  async function account() {
    const body = await (await request(`${API}/users/get_current_account`)).json();
    return { name: body.name?.display_name ?? '', email: body.email ?? '' };
  }

  return { name, read, write, account, folderUrl: async () => `https://www.dropbox.com/home/Apps/${encodeURIComponent(config.folder)}` };
}
