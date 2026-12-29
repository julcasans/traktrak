// Which provider this browser uses, the sign-in popup, and short-lived access tokens from the
// broker (broker.js). The refresh token never reaches the page: it stays in the broker's
// HttpOnly cookie.
import { PROVIDERS } from './providers/index.js';
import { StorageError, NotConnectedError } from './errors.js';

const EARLY = 60_000; // renew a minute before the token expires
const SIGN_IN_LIMIT = 10 * 60_000;

// `deps` is { fetchFn, clock, storage, session, text }: `storage` lasts, `session` is this tab's.
export function createConnection(config, deps) {
  const { fetchFn, clock, storage, session, text } = deps;
  const { appId, authPath } = config;
  // The broker's callback page writes this key and answers on this channel.
  const CONNECTION_KEY = `${appId}.connection`;
  const CHANNEL = `${appId}-auth`;
  const TOKEN_KEY = (provider) => `${appId}.token.${provider}`;
  const nameOf = (provider) => PROVIDERS[provider].name;
  const post = (provider, action) => fetchFn(`${authPath}/${provider}/${action}`, {
    method: 'POST', cache: 'no-store', credentials: 'same-origin',
  });

  function current() {
    try {
      const saved = JSON.parse(storage.getItem(CONNECTION_KEY));
      return config.providers.includes(saved?.provider) ? saved.provider : null;
    } catch {
      return null;
    }
  }

  const tokens = new Map(); // provider → { token, expiresAt }
  const renewing = new Map(); // provider → the request on its way

  // The connection as saved. It changes with every sign-in, also to another account of the same
  // provider, so work begun with one connection never goes on with another.
  const stamp = () => { try { return storage.getItem(CONNECTION_KEY); } catch { return null; } };
  const lost = (provider) => new NotConnectedError(text('connection_lost', { name: nameOf(provider) }));

  function forgetToken(provider) {
    tokens.delete(provider);
    try { session?.removeItem(TOKEN_KEY(provider)); } catch { /* storage blocked */ }
  }

  function forgetTokens() {
    renewing.clear();
    for (const provider of config.providers) forgetToken(provider);
  }

  function forgetConnection(provider) {
    forgetTokens();
    if (current() === provider) storage.removeItem(CONNECTION_KEY);
  }

  function cached(provider) {
    let entry = tokens.get(provider);
    if (!entry) {
      try { entry = JSON.parse(session.getItem(TOKEN_KEY(provider))); } catch { /* none */ }
    }
    return entry?.token && entry.expiresAt - EARLY > clock() ? entry.token : null;
  }

  async function renew(provider) {
    const started = stamp();
    const params = { name: nameOf(provider) };
    let response;
    try {
      response = await post(provider, 'token');
    } catch {
      throw new StorageError('renew_offline', text('renew_offline', params));
    }
    const body = await response.json().catch(() => ({}));
    if (started !== stamp()) throw lost(provider); // disconnected, or connected again, meanwhile
    if (response.status === 401) {
      forgetConnection(provider);
      throw lost(provider);
    }
    if (!response.ok || !body.access_token) {
      const code = { 500: 'not_configured', 502: 'renew_unreachable' }[response.status] ?? 'renew_failed';
      throw new StorageError(code, text(code, { ...params, status: response.status }), response.status);
    }
    const entry = { token: body.access_token, expiresAt: clock() + body.expires_in * 1000 };
    tokens.set(provider, entry);
    try { session?.setItem(TOKEN_KEY(provider), JSON.stringify(entry)); } catch { /* memory only */ }
    return entry.token;
  }

  // `force` skips the cached token, after the provider rejected it.
  function accessToken(provider, { force = false } = {}) {
    if (force) forgetToken(provider);
    const token = cached(provider);
    if (token) return Promise.resolve(token);
    if (!renewing.has(provider)) {
      const request = renew(provider).finally(() => {
        if (renewing.get(provider) === request) renewing.delete(provider);
      });
      renewing.set(provider, request);
    }
    return renewing.get(provider);
  }

  // The tokens of the connection as it is now, for one piece of work.
  function tokensFor(provider) {
    const started = stamp();
    return async (options) => {
      if (started !== stamp()) throw lost(provider);
      return accessToken(provider, options);
    };
  }

  // Call from a click, so the browser allows the popup. Resolves once connected.
  // If the popup is blocked, the whole page goes to the provider and comes back here.
  function connect(provider) {
    const start = `${authPath}/${provider}/start`;
    const lang = encodeURIComponent(text.language());
    const popup = window.open(`${start}?mode=popup&lang=${lang}`, `${appId}-sign-in`, 'popup,width=520,height=720');
    if (!popup) {
      const back = location.pathname + location.search + location.hash;
      location.assign(`${start}?mode=page&lang=${lang}&return=${encodeURIComponent(back)}`);
      return new Promise(() => {});
    }
    // The provider's pages may cut the link to the popup (Cross-Origin-Opener-Policy),
    // so the callback page answers on a channel rather than through window.opener.
    return new Promise((resolve, reject) => {
      const channel = new BroadcastChannel(CHANNEL);
      const finish = () => { clearTimeout(timer); channel.close(); };
      const timer = setTimeout(() => {
        finish();
        reject(new StorageError('sign_in_timeout', text('sign_in_timeout')));
      }, SIGN_IN_LIMIT);
      channel.onmessage = ({ data }) => {
        if (data?.provider !== provider) return;
        finish();
        if (data.ok) {
          forgetTokens();
          resolve();
        } else {
          reject(new StorageError('sign_in_failed', String(data.error)));
        }
      };
    });
  }

  // Forgets the connection in this browser and revokes the grant at the provider.
  async function disconnect(provider) {
    try {
      await post(provider, 'revoke');
    } catch { /* the connection is forgotten here anyway */ }
    forgetConnection(provider);
  }

  // Another tab connected or disconnected. The tokens may be another account's, so they go first.
  function onChange(callback) {
    const listen = (event) => {
      if (event.key !== CONNECTION_KEY && event.key !== null) return; // null: everything was cleared
      forgetTokens();
      callback(current());
    };
    globalThis.addEventListener?.('storage', listen);
    return () => globalThis.removeEventListener?.('storage', listen);
  }

  return { current, tokensFor, connect, disconnect, onChange };
}
