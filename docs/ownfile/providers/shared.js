import { StorageError } from '../errors.js';

// What every adapter needs: requests with the access token, and errors with a code.
// A 401 means that the token expired early: renew it once and repeat.
export function providerTools(name, { getToken, fetchFn, text, config }) {
  const error = (code, status, params) => new StorageError(code, text(code, { name, file: config.file, status, ...params }), status);

  async function call(url, { headers = {}, ...options } = {}) {
    let response;
    for (const force of [false, true]) {
      const token = await getToken({ force });
      try {
        response = await fetchFn(url, {
          cache: 'no-store', ...options, headers: { ...headers, Authorization: `Bearer ${token}` },
        });
      } catch {
        throw error('unreachable', 0);
      }
      if (response.status !== 401) break;
    }
    return response;
  }

  function failure(status, detail = '') {
    const code = { 401: 'access_rejected', 429: 'busy', 503: 'busy', 507: 'quota_full' }[status];
    if (code) return error(code, status);
    const plain = error('provider_error', status);
    return detail ? new StorageError(plain.code, `${plain.message}: ${detail}`, status) : plain;
  }

  return { call, error, failure };
}
