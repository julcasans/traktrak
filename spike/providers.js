// Minimal clients for the conditional-write spike (user-storage-spec.md §12, question 1).
// Each provider: create(text) → id, version(id), content(id), write(id, text, version) conditional,
// overwrite(id, text) unconditional, remove(id). Writes return { status, ok, conflict, version, detail }.

export async function call(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store', ...options });
  } catch (error) {
    return { status: 0, ok: false, text: '', detail: `network or CORS error: ${error.message}` };
  }
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, ok: response.ok, text, json, headers: response.headers };
}

export function fail(step, r) {
  return new Error(`${step}: HTTP ${r.status} ${r.detail ?? r.text.slice(0, 300)}`);
}

const result = (r, version, conflictStatus) => ({
  status: r.status,
  ok: r.ok,
  conflict: r.status === conflictStatus,
  version,
  detail: r.ok ? '' : (r.detail ?? r.text.slice(0, 300)),
});

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export function googleDrive(token) {
  const G = 'https://www.googleapis.com';
  const auth = { Authorization: `Bearer ${token}` };
  const json = { ...auth, 'Content-Type': 'application/json' };
  return {
    name: 'Google Drive',
    conflictStatus: 412,
    async create(text) {
      const r = await call(`${G}/drive/v3/files?fields=id`, {
        method: 'POST', headers: json,
        body: JSON.stringify({ name: `ptrl-spike-${stamp()}.json`, mimeType: 'application/json' }),
      });
      if (!r.ok) throw fail('create', r);
      const w = await call(`${G}/upload/drive/v3/files/${r.json.id}?uploadType=media`, { method: 'PATCH', headers: json, body: text });
      if (!w.ok) throw fail('create content', w);
      return r.json.id;
    },
    // The spec's rule: read the v2 etag before the content.
    async version(id) {
      const r = await call(`${G}/drive/v2/files/${id}?fields=etag`, { headers: auth });
      if (!r.ok) throw fail('etag', r);
      return r.json.etag;
    },
    async content(id) {
      const r = await call(`${G}/drive/v3/files/${id}?alt=media`, { headers: auth });
      if (!r.ok) throw fail('content', r);
      return r.text;
    },
    async write(id, text, version) {
      const r = await call(`${G}/upload/drive/v2/files/${id}?uploadType=media&fields=etag`, {
        method: 'PUT', headers: { ...json, 'If-Match': version }, body: text,
      });
      return result(r, r.json?.etag, 412);
    },
    async overwrite(id, text) {
      const r = await call(`${G}/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: json, body: text });
      return result(r, undefined, 412);
    },
    // Extras: does v3 ignore If-Match, and does If-Match: * write unconditionally?
    async writeV3IfMatch(id, text, version) {
      const r = await call(`${G}/upload/drive/v3/files/${id}?uploadType=media`, {
        method: 'PATCH', headers: { ...json, 'If-Match': version }, body: text,
      });
      return result(r, undefined, 412);
    },
    async remove(id) {
      // To the trash, not deleted for good.
      await call(`${G}/drive/v3/files/${id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ trashed: true }) });
    },
  };
}

export function oneDrive(token) {
  const M = 'https://graph.microsoft.com/v1.0/me/drive';
  const auth = { Authorization: `Bearer ${token}` };
  const json = { ...auth, 'Content-Type': 'application/json' };
  let contentRoute = null; // which read route worked, reported in the log
  return {
    name: 'OneDrive',
    conflictStatus: 412,
    get contentRoute() { return contentRoute; },
    async create(text) {
      // Inside the app folder: the only place Files.ReadWrite.AppFolder can reach.
      const r = await call(`${M}/special/approot:/ptrl-spike/test-${stamp()}.json:/content`, { method: 'PUT', headers: json, body: text });
      if (!r.ok) throw fail('create', r);
      return r.json.id;
    },
    async version(id) {
      const r = await call(`${M}/items/${id}?select=id,eTag,cTag`, { headers: auth });
      if (!r.ok) throw fail('etag', r);
      return r.json.eTag;
    },
    async content(id) {
      if (contentRoute !== 'downloadUrl') {
        const r = await call(`${M}/items/${id}/content`, { headers: auth });
        if (r.ok) { contentRoute = '/content'; return r.text; }
        if (contentRoute === '/content') throw fail('content', r);
      }
      const meta = await call(`${M}/items/${id}?select=id,@microsoft.graph.downloadUrl`, { headers: auth });
      if (!meta.ok) throw fail('download url', meta);
      const r = await call(meta.json['@microsoft.graph.downloadUrl']);
      if (!r.ok) throw fail('content via downloadUrl', r);
      contentRoute = 'downloadUrl';
      return r.text;
    },
    async write(id, text, version) {
      const r = await call(`${M}/items/${id}/content`, { method: 'PUT', headers: { ...json, 'If-Match': version }, body: text });
      return result(r, r.json?.eTag, 412);
    },
    async overwrite(id, text) {
      const r = await call(`${M}/items/${id}/content`, { method: 'PUT', headers: json, body: text });
      return result(r, r.json?.eTag, 412);
    },
    async remove(id) {
      // To the OneDrive recycle bin.
      await call(`${M}/items/${id}`, { method: 'DELETE', headers: auth });
    },
  };
}

export function dropbox(token) {
  const C = 'https://content.dropboxapi.com/2';
  const A = 'https://api.dropboxapi.com/2';
  const auth = { Authorization: `Bearer ${token}` };
  const upload = (path, text, mode) => call(`${C}/files/upload`, {
    method: 'POST',
    headers: {
      ...auth,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': JSON.stringify({ path, mode, autorename: false, strict_conflict: true, mute: true }),
    },
    body: text,
  });
  return {
    name: 'Dropbox',
    conflictStatus: 409,
    async create(text) {
      const path = `/ptrl-spike/test-${stamp()}.json`;
      const r = await upload(path, text, 'add');
      if (!r.ok) throw fail('create', r);
      return path;
    },
    async version(path) {
      const r = await call(`${A}/files/get_metadata`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
      });
      if (!r.ok) throw fail('metadata', r);
      return r.json.rev;
    },
    async content(path) {
      const r = await call(`${C}/files/download`, {
        method: 'POST', headers: { ...auth, 'Dropbox-API-Arg': JSON.stringify({ path }) },
      });
      if (!r.ok) throw fail('download', r);
      return r.text;
    },
    async write(path, text, rev) {
      const r = await upload(path, text, { '.tag': 'update', update: rev });
      return result(r, r.json?.rev, 409);
    },
    async overwrite(path, text) {
      const r = await upload(path, text, 'overwrite');
      return result(r, r.json?.rev, 409);
    },
    async remove(path) {
      // Dropbox keeps deleted files recoverable for at least 30 days.
      await call(`${A}/files/delete_v2`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
      });
    },
  };
}
