// Connecting the storage (user-storage-spec.md §4): which provider this browser uses,
// the sign-in popup, and short-lived access tokens from the token broker (/auth/*).
// The refresh token never reaches this page: it stays in the broker's HttpOnly cookie.

import { tr, language } from './i18n.js';

// Also written by the broker's callback page (functions/auth/[[path]].js).
const CONNECTION_KEY = 'traktrak.connection';
const CHANNEL = 'traktrak-auth';
const TOKEN_KEY = (provider) => `traktrak.token.${provider}`;
const EARLY = 60_000; // renew a minute before the token expires
const SIGN_IN_LIMIT = 10 * 60_000;

// In the order the page offers them. `history` says where the provider keeps earlier versions;
// `revokes` is false where the provider has no way for the app to withdraw its own access.
export const PROVIDERS = {
  google: {
    name: 'Google Drive',
    get history() { return tr('In Google Drive, right-click the file, choose File information, then Manage versions.'); },
    revokes: true,
  },
  onedrive: {
    name: 'OneDrive',
    get history() { return tr('In OneDrive, right-click the file and choose Version history.'); },
    revokes: false,
    manageUrl: 'https://account.live.com/consent/Manage',
  },
  dropbox: {
    name: 'Dropbox',
    get history() { return tr('In Dropbox, open the file\'s menu and choose Version history.'); },
    revokes: true,
  },
};

export const providerName = (provider) => PROVIDERS[provider]?.name ?? provider;

export class NotConnectedError extends Error {
  constructor(provider) {
    super(tr('This browser is no longer connected to {name}. Connect it again.', { name: providerName(provider) }));
    this.name = 'NotConnectedError';
  }
}

export function readConnection() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONNECTION_KEY));
    return Object.hasOwn(PROVIDERS, saved?.provider) ? { provider: saved.provider } : null;
  } catch {
    return null;
  }
}

const tokens = new Map(); // provider → { token, expiresAt }
const renewing = new Map(); // provider → the request on its way

function forget(provider) {
  tokens.delete(provider);
  try { sessionStorage.removeItem(TOKEN_KEY(provider)); } catch { /* storage blocked */ }
}

function forgetConnection(provider) {
  forget(provider);
  if (readConnection()?.provider === provider) localStorage.removeItem(CONNECTION_KEY);
}

function cached(provider) {
  let entry = tokens.get(provider);
  if (!entry) {
    try { entry = JSON.parse(sessionStorage.getItem(TOKEN_KEY(provider))); } catch { /* none */ }
  }
  return entry?.token && entry.expiresAt - EARLY > Date.now() ? entry.token : null;
}

async function renew(provider) {
  const name = providerName(provider);
  let response;
  try {
    response = await fetch(`/auth/${provider}/token`, { method: 'POST', cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new Error(tr('Could not renew access to {name}. Check your connection.', { name }));
  }
  if (response.status === 401) {
    forgetConnection(provider);
    throw new NotConnectedError(provider);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw new Error({
      500: tr('Signing in to {name} is not set up on this server.', { name }),
      502: tr('{name} could not be reached to renew access. Try again in a moment.', { name }),
    }[response.status] ?? tr('Could not renew access to {name} (error {status}).', { name, status: response.status }));
  }
  const entry = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  tokens.set(provider, entry);
  try { sessionStorage.setItem(TOKEN_KEY(provider), JSON.stringify(entry)); } catch { /* memory only */ }
  return entry.token;
}

// `force` skips the cached token, after the provider rejected it.
export function accessToken(provider, { force = false } = {}) {
  if (force) forget(provider);
  const token = cached(provider);
  if (token) return Promise.resolve(token);
  if (!renewing.has(provider)) {
    renewing.set(provider, renew(provider).finally(() => renewing.delete(provider)));
  }
  return renewing.get(provider);
}

// Call from a click, so the browser allows the popup. Resolves once connected.
// If the popup is blocked, the whole page goes to the provider and comes back here.
export function connect(provider) {
  const start = `/auth/${provider}/start`;
  const popup = window.open(`${start}?mode=popup&lang=${language()}`, 'traktrak-sign-in', 'popup,width=520,height=720');
  if (!popup) {
    const back = location.pathname + location.search + location.hash;
    location.assign(`${start}?mode=page&lang=${language()}&return=${encodeURIComponent(back)}`);
    return new Promise(() => {});
  }
  // The provider's pages may cut the link to the popup (Cross-Origin-Opener-Policy),
  // so the callback page answers on a channel rather than through window.opener.
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(CHANNEL);
    const finish = () => { clearTimeout(timer); channel.close(); };
    const timer = setTimeout(() => {
      finish();
      reject(new Error(tr('The sign-in took too long. Try again.')));
    }, SIGN_IN_LIMIT);
    channel.onmessage = ({ data }) => {
      if (data?.provider !== provider) return;
      finish();
      forget(provider);
      if (data.ok) resolve();
      else reject(new Error(data.error));
    };
  });
}

// Forgets the connection in this browser and revokes the grant at the provider.
export async function disconnect(provider) {
  try {
    await fetch(`/auth/${provider}/revoke`, { method: 'POST', cache: 'no-store', credentials: 'same-origin' });
  } catch { /* the connection is forgotten here anyway */ }
  forgetConnection(provider);
}

// Another tab connected or disconnected.
export function onConnectionChange(callback) {
  window.addEventListener('storage', (event) => {
    if (event.key === CONNECTION_KEY) callback(readConnection());
  });
}
