// GitHub storage (spec §4.1): read, apply, write with sha, retry on conflict.
import { emptyData, validateData } from './core.js';

export const DEFAULTS = { owner: 'julcasans', repo: 'pages-to-read-later' };
export const MAX_ATTEMPTS = 5;
const PATH = 'data/links.json';
const API = 'https://api.github.com';

const encode = (text) => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const decode = (base64) => new TextDecoder().decode(
  Uint8Array.from(atob(base64.replace(/\s/g, '')), (c) => c.charCodeAt(0)),
);

export class GitHubError extends Error {
  constructor(status, detail) {
    const hint = {
      401: 'The token was rejected. It may be wrong or expired.',
      403: 'Access denied. The token needs Contents: read and write (or you hit a rate limit).',
      404: 'Not found. Check the owner, the repo name and that the token covers this repo.',
    }[status];
    super(hint ?? `GitHub error ${status}${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

export function createStore({ owner, repo, token }, {
  fetchFn = (...args) => fetch(...args),
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const base = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetchFn(url, {
        ...options,
        // GitHub allows 60 s of caching; a cached sha would always conflict.
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    } catch {
      throw new Error('Could not reach GitHub. Check your connection.');
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new GitHubError(response.status, body.message);
    }
    return response.json();
  }

  async function load() {
    let file;
    try {
      file = await request(`${base}/contents/${PATH}`);
    } catch (error) {
      if (error.status !== 404) throw error;
      await request(base); // throws if the repo itself is unreachable
      return { data: emptyData(), sha: null };
    }
    // Files over 1 MB come back without content; the blob endpoint has it.
    const content = file.encoding === 'base64' ? file.content : (await request(`${base}/git/blobs/${file.sha}`)).content;
    return { data: validateData(JSON.parse(decode(content))), sha: file.sha };
  }

  // `apply(data)` mutates a fresh copy and may run more than once.
  // It returns { message, result }; a null message means there is nothing to write.
  async function commit(apply) {
    for (let attempt = 1; ; attempt++) {
      const { data, sha } = await load();
      const { message, result } = apply(data);
      if (!message) return { data, result };
      try {
        await request(`${base}/contents/${PATH}`, {
          method: 'PUT',
          body: JSON.stringify({ message, content: encode(`${JSON.stringify(data, null, 2)}\n`), ...(sha && { sha }) }),
        });
        return { data, result };
      } catch (error) {
        if (error.status !== 409 && error.status !== 422) throw error;
        if (attempt >= MAX_ATTEMPTS) {
          throw new Error(`Could not save: the list kept changing (${MAX_ATTEMPTS} attempts). Try again.`);
        }
        await wait(attempt * 300 + Math.random() * 200);
      }
    }
  }

  async function test() {
    await request(base);
    return load();
  }

  return { load, commit, test };
}
