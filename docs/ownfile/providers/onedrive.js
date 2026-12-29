// Scope Files.ReadWrite.AppFolder: the app sees only Apps/<name of the app>. The conditional write,
// If-Match on PUT …/content, works in practice but is not documented, so the write log stays.
import { providerTools } from './shared.js';

const GRAPH = 'https://graph.microsoft.com/v1.0/me';
const APPROOT = `${GRAPH}/drive/special/approot`;

export function createOneDriveAdapter(context) {
  const name = 'OneDrive';
  const { config, cache } = context;
  const { call, error, failure } = providerTools(name, context);
  if (!cache.has('onedrive')) cache.set('onedrive', {});
  const ids = cache.get('onedrive'); // { file }
  const path = `${APPROOT}:/${encodeURIComponent(config.file)}`;

  async function graphFailure(response) {
    const body = await response.json().catch(() => ({}));
    const detail = body.error?.message ?? body.error?.code ?? '';
    if (response.status === 403 && /quota/i.test(detail)) return error('quota_full', 403);
    return failure(response.status, detail);
  }

  async function read() {
    for (let attempt = 0; attempt < 2; attempt++) {
      // The version first, then the content (as for Drive).
      const meta = await call(`${path}?$select=id,eTag`);
      if (meta.status === 404) return { text: null, version: null };
      if (!meta.ok) throw await graphFailure(meta);
      const { id, eTag } = await meta.json();
      if (!id || !eTag) throw error('no_version', meta.status);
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
      : await call(`${path}:/content?@microsoft.graph.conflictBehavior=fail`, {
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
