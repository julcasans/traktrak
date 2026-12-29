// The token broker: a server function on the app's own origin (Cloudflare Workers and Pages, Deno,
// Bun, Node: anything with the standard Request, Response and crypto.subtle).
// It only completes and renews OAuth sign-ins. It stores nothing: the refresh token lives in an
// encrypted HttpOnly cookie, so page scripts only ever see short-lived access tokens.
//
//   GET  /auth/:provider/start      → the provider's consent page (code flow, PKCE, state)
//   GET  /auth/:provider/callback   → exchanges the code, sets the cookie, tells the page
//   POST /auth/:provider/token      → a fresh access token from the cookie
//   POST /auth/:provider/revoke     → revokes at the provider and clears the cookie
//
// Environment: COOKIE_KEY (32 random bytes, base64), and per provider its client ID and secret:
// GOOGLE_CLIENT_ID/SECRET, MICROSOFT_CLIENT_ID/SECRET, DROPBOX_APP_KEY/SECRET.
//
// This file imports nothing, so it can also be copied on its own.

// Microsoft needs the scopes again when it renews the token.
const MICROSOFT_SCOPE = 'offline_access Files.ReadWrite.AppFolder User.Read';

const PROVIDERS = {
  google: {
    name: 'Google Drive',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    clientId: (env) => env.GOOGLE_CLIENT_ID,
    clientSecret: (env) => env.GOOGLE_CLIENT_SECRET,
    // Google gives a refresh token only with access_type=offline, and again only with prompt=consent.
    authorizeParams: {
      scope: 'https://www.googleapis.com/auth/drive.file',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
    },
    // Revoking the access token also revokes the refresh token it came from.
    revoke: (fetchFn, { access }) => fetchFn('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: access }),
    }),
  },
  onedrive: {
    name: 'OneDrive',
    // "common": personal Microsoft accounts and work or school accounts.
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    clientId: (env) => env.MICROSOFT_CLIENT_ID,
    clientSecret: (env) => env.MICROSOFT_CLIENT_SECRET,
    authorizeParams: { scope: MICROSOFT_SCOPE },
    tokenParams: { scope: MICROSOFT_SCOPE },
    // Microsoft has no endpoint that withdraws one app's access; the user does it in their account.
    revoke: null,
  },
  dropbox: {
    name: 'Dropbox',
    authorize: 'https://www.dropbox.com/oauth2/authorize',
    token: 'https://api.dropboxapi.com/oauth2/token',
    clientId: (env) => env.DROPBOX_APP_KEY,
    clientSecret: (env) => env.DROPBOX_APP_SECRET,
    authorizeParams: { token_access_type: 'offline' },
    // Revoking the access token also revokes the refresh token it came from.
    revoke: (fetchFn, { access }) => fetchFn('https://api.dropboxapi.com/2/auth/token/revoke', {
      method: 'POST', headers: { Authorization: `Bearer ${access}` },
    }),
  },
};

const PENDING_SECONDS = 600;
const TOKEN_SECONDS = 400 * 24 * 3600; // the longest lifetime browsers accept; renewed on every use

// --- encoding and crypto ------------------------------------------------------------------

const toBase64Url = (bytes) => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const fromBase64Url = (text) => Uint8Array.from(
  atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0),
);
const randomText = (bytes) => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

const keys = new Map();
function cookieKey(env) {
  const raw = env.COOKIE_KEY;
  if (!raw) throw new Error('COOKIE_KEY is not set');
  if (!keys.has(raw)) {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (bytes.length !== 32) throw new Error('COOKIE_KEY must be 32 bytes, base64');
    keys.set(raw, crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']));
  }
  return keys.get(raw);
}

// `purpose` is bound to the ciphertext, so one cookie cannot be replayed as another.
async function seal(env, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(purpose);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await cookieKey(env), plain));
  return toBase64Url(new Uint8Array([...iv, ...sealed]));
}

async function unseal(env, purpose, text) {
  if (!text) return null;
  try {
    const bytes = fromBase64Url(text);
    const additionalData = new TextEncoder().encode(purpose);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData }, await cookieKey(env), bytes.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null; // tampered, from another key, or not ours
  }
}

// --- language -----------------------------------------------------------------------------
// The page says which language it shows (`lang` on start); the cookie carries it to the callback.

const TEXTS = {
  en: {
    connected: 'Connected to {name}. You can close this window.',
    try_again: '{error} You can close this window and try again.',
    back: 'Back to {app}',
    expired: 'The sign-in could not be completed (it expired or was started elsewhere).',
    denied: 'Access to {name} was not allowed.',
    incomplete: '{name} did not complete the sign-in.',
    unreachable: '{name} could not be reached.',
    not_configured: 'Signing in to {name} is not set up on this server.',
  },
  es: {
    connected: 'Conectado a {name}. Puedes cerrar esta ventana.',
    try_again: '{error} Puedes cerrar esta ventana e intentarlo de nuevo.',
    back: 'Volver a {app}',
    expired: 'No se pudo completar el inicio de sesión (caducó o se empezó en otro sitio).',
    denied: 'No se permitió el acceso a {name}.',
    incomplete: '{name} no completó el inicio de sesión.',
    unreachable: 'No se pudo contactar con {name}.',
    not_configured: 'El inicio de sesión en {name} no está configurado en este servidor.',
  },
};

// --- HTTP helpers -------------------------------------------------------------------------

const readCookie = (request, name) => {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
};

function respond(status, body, { cookies = [], headers = {} } = {}) {
  // A static host's header rules do not reach a function's answers, so they carry their own.
  const out = new Headers({
    'Cache-Control': 'no-store',
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  for (const cookie of cookies) out.append('Set-Cookie', cookie);
  if (body !== null && typeof body === 'object') {
    out.set('Content-Type', 'application/json');
    return new Response(JSON.stringify(body), { status, headers: out });
  }
  return new Response(body, { status, headers: out });
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Why a sign-in or a renewal failed, in the server's log (the dev.mjs terminal, or
// `wrangler pages deployment tail` in production): the provider's error code and the first line
// of its description with any email address taken out, never a code, token or secret. The pages only say "did not complete".
const clean = (text) => String(text ?? '').split(/\r?\n/)[0].replace(/[\x00-\x1f\x7f]/g, ' ')
  .replace(/[^\s'"<>()]+@[^\s'"<>()]+/g, '<account>').slice(0, 300);
function logFailure(provider, step, detail) {
  console.warn(`[auth] ${provider} ${step}: ${detail}`);
}
const describeAnswer = (answer) => {
  if (answer.unreachable) return 'the provider could not be reached';
  const { error, error_description: description } = answer.body;
  return [`HTTP ${answer.status}`, error ? clean(typeof error === 'string' ? error : JSON.stringify(error)) : null, description ? clean(description) : null]
    .filter(Boolean).join(' ');
};

// Only same-origin paths, so the broker cannot be used to redirect elsewhere.
const safeReturn = (path) => (typeof path === 'string' && /^\/(?![/\\])/.test(path) ? path : '/');

async function tokenRequest(fetchFn, config, env, fields) {
  let response;
  try {
    response = await fetchFn(config.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...config.tokenParams, ...fields, client_id: config.clientId(env), client_secret: config.clientSecret(env),
      }),
    });
  } catch {
    return { unreachable: true };
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, body };
}

// --- the broker ---------------------------------------------------------------------------

// `appId` and `authPath` must be the ones of createClient. Returns { handle(request, env, fetchFn?) }.
export function createBroker({
  appId, appName, cookiePrefix = appId, authPath = '/auth', providers = Object.keys(PROVIDERS), messages = {},
} = {}) {
  const need = (ok, message) => { if (!ok) throw new TypeError(`ownfile: ${message}`); };
  need(/^[a-z][a-z0-9-]*$/.test(appId ?? ''), 'appId must be lower-case letters, digits and dashes');
  need(typeof appName === 'string' && appName.trim(), 'appName is required');
  need(/^[\w-]+$/.test(cookiePrefix), 'cookiePrefix must be letters, digits, dashes and underscores');
  need(/^(\/[\w-]+)+$/.test(authPath), 'authPath must look like "/auth"');
  need(Array.isArray(providers), 'providers must be a list');
  for (const id of providers) need(Object.hasOwn(PROVIDERS, id), `unknown provider "${id}"`);

  const PENDING = `${cookiePrefix}_pending`;
  const TOKEN = (provider) => `${cookiePrefix}_${provider}`;
  const setCookie = (name, value, seconds) => `${name}=${value}; Max-Age=${seconds}; Path=${authPath}; HttpOnly; Secure; SameSite=Lax`;
  const clearCookie = (name) => setCookie(name, '', 0);

  // `messages` is { language: { code: text } }: it changes texts, or adds a language.
  const texts = { ...TEXTS };
  for (const [lang, own] of Object.entries(messages)) texts[lang] = { ...TEXTS.en, ...TEXTS[lang], ...own };
  const say = (lang, code, params = {}) => texts[lang][code].replace(/\{(\w+)\}/g, (all, key) => ({ app: appName, ...params })[key] ?? all);
  // Without a page's choice (the cookie is gone), the browser's first language decides.
  const pickLang = (request, asked) => {
    const wanted = (asked ?? request.headers.get('Accept-Language') ?? '').toLowerCase().match(/^[a-z]+(?![a-z])/)?.[0];
    return wanted && Object.hasOwn(texts, wanted) ? wanted : 'en';
  };

  // The page the provider sends the popup back to. It records the connection for this browser,
  // tells the page that opened it, and closes. Without a popup it goes back to where it started.
  // After a failure it stays open, so the message can be read.
  function callbackPage({ lang, ...result }, cookies) {
    const nonce = randomText(16);
    const message = say(lang, result.ok ? 'connected' : 'try_again', result);
    const data = JSON.stringify({ ...result, key: `${appId}.connection`, channel: `${appId}-auth` }).replaceAll('<', '\\u003c');
    const html = `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${escapeHtml(appName)}</title></head>
<body>
<p>${escapeHtml(message)}</p>
<p><a href="${escapeHtml(result.back)}">${escapeHtml(say(lang, 'back'))}</a></p>
<script type="application/json" id="result">${data}</script>
<script nonce="${nonce}">
const r = JSON.parse(document.getElementById('result').textContent);
if (r.ok) localStorage.setItem(r.key, JSON.stringify({ provider: r.provider, at: Date.now() }));
if (r.mode === 'page') {
  if (r.ok) location.replace(r.back);
} else {
  new BroadcastChannel(r.channel).postMessage({ provider: r.provider, ok: r.ok, error: r.error });
  if (r.ok) window.close();
}
</script>
</body>
</html>`;
    return respond(200, html, {
      cookies,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    });
  }

  // --- endpoints ----------------------------------------------------------------------------

  async function start(request, env, provider, config) {
    const url = new URL(request.url);
    const verifier = randomText(32);
    const state = randomText(16);
    const pending = await seal(env, PENDING, {
      provider,
      state,
      verifier,
      mode: url.searchParams.get('mode') === 'page' ? 'page' : 'popup',
      back: safeReturn(url.searchParams.get('return')),
      lang: pickLang(request, url.searchParams.get('lang')),
    });
    const target = new URL(config.authorize);
    target.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.clientId(env),
      redirect_uri: `${url.origin}${authPath}/${provider}/callback`,
      state,
      code_challenge: toBase64Url(await sha256(verifier)),
      code_challenge_method: 'S256',
      ...config.authorizeParams,
    });
    return respond(302, null, {
      cookies: [setCookie(PENDING, pending, PENDING_SECONDS)],
      headers: { Location: target.href },
    });
  }

  async function callback(request, env, provider, config, fetchFn) {
    const url = new URL(request.url);
    const pending = await unseal(env, PENDING, readCookie(request, PENDING));
    const cookies = [clearCookie(PENDING)];
    const result = { provider, name: config.name, mode: pending?.mode ?? 'popup', back: pending?.back ?? '/', lang: pickLang(request, pending?.lang) };
    const fail = (error) => callbackPage({ ...result, ok: false, error: say(result.lang, error, { name: config.name }) }, cookies);

    if (!pending || pending.provider !== provider || pending.state !== url.searchParams.get('state')) {
      logFailure(provider, 'callback', !pending
        ? 'no pending sign-in cookie (expired, or started on another host such as 127.0.0.1)'
        : 'the state does not match the sign-in that was started');
      return fail('expired');
    }
    if (url.searchParams.get('error')) {
      logFailure(provider, 'callback', ['the provider returned', clean(url.searchParams.get('error')),
        clean(url.searchParams.get('error_description'))].filter(Boolean).join(' '));
      return fail(url.searchParams.get('error') === 'access_denied'
        ? 'denied'
        : 'incomplete');
    }
    const exchange = await tokenRequest(fetchFn, config, env, {
      grant_type: 'authorization_code',
      code: url.searchParams.get('code') ?? '',
      redirect_uri: `${url.origin}${authPath}/${provider}/callback`,
      code_verifier: pending.verifier,
    });
    if (!exchange.ok || !exchange.body.refresh_token) {
      logFailure(provider, 'code exchange', exchange.ok ? 'the answer has no refresh token' : describeAnswer(exchange));
      return fail(exchange.unreachable ? 'unreachable' : 'incomplete');
    }
    cookies.push(setCookie(TOKEN(provider), await seal(env, provider, { refresh: exchange.body.refresh_token }), TOKEN_SECONDS));
    return callbackPage({ ...result, ok: true }, cookies);
  }

  // Shared by token and revoke: a fresh access token, and the cookie to send back.
  async function refresh(request, env, provider, config, fetchFn) {
    const saved = await unseal(env, provider, readCookie(request, TOKEN(provider)));
    if (!saved?.refresh) return { status: 401, error: 'not_connected' };
    const renewed = await tokenRequest(fetchFn, config, env, { grant_type: 'refresh_token', refresh_token: saved.refresh });
    if (!renewed.ok || !renewed.body.access_token) logFailure(provider, 'renewal', describeAnswer(renewed));
    if (renewed.unreachable) return { status: 502, error: 'provider_unreachable' };
    if (renewed.status === 400 || renewed.status === 401) {
      // The provider refused our app's own credentials (a wrong or expired secret), not the user's
      // grant: keep the cookie, so users are connected again as soon as the secret is fixed.
      if (['invalid_client', 'unauthorized_client'].includes(renewed.body.error)) return { status: 500, error: 'not_configured' };
      return { status: 401, error: 'not_connected', clear: true };
    }
    if (!renewed.ok || !renewed.body.access_token) return { status: 502, error: 'provider_error' };
    const refreshToken = renewed.body.refresh_token ?? saved.refresh; // some providers rotate it
    return {
      status: 200,
      access: renewed.body.access_token,
      expiresIn: Number(renewed.body.expires_in) || 3600,
      cookie: setCookie(TOKEN(provider), await seal(env, provider, { refresh: refreshToken }), TOKEN_SECONDS),
    };
  }

  async function token(request, env, provider, config, fetchFn) {
    const r = await refresh(request, env, provider, config, fetchFn);
    if (r.status !== 200) {
      return respond(r.status, { error: r.error }, { cookies: r.clear ? [clearCookie(TOKEN(provider))] : [] });
    }
    return respond(200, { access_token: r.access, expires_in: r.expiresIn }, { cookies: [r.cookie] });
  }

  async function revoke(request, env, provider, config, fetchFn) {
    const r = await refresh(request, env, provider, config, fetchFn);
    let revoked = false;
    if (r.status === 200 && config.revoke) {
      try {
        revoked = (await config.revoke(fetchFn, { access: r.access })).ok;
      } catch { /* best effort: the cookie is cleared anyway */ }
    }
    return respond(200, { revoked }, { cookies: [clearCookie(TOKEN(provider))] });
  }

  const ROUTES = {
    'GET start': start,
    'GET callback': callback,
    'POST token': token,
    'POST revoke': revoke,
  };

  async function handle(request, env, fetchFn = (...args) => fetch(...args)) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${authPath}/`)) return respond(404, { error: 'not_found' });
    const [provider, action, extra] = url.pathname.slice(authPath.length + 1).split('/');
    const route = ROUTES[`${request.method} ${action}`];
    const config = providers.includes(provider) ? PROVIDERS[provider] : null;
    if (!route || !config || extra !== undefined) return respond(404, { error: 'not_found' });
    if (!config.clientId(env) || !config.clientSecret(env) || !env.COOKIE_KEY) {
      // The sign-in window says so, instead of showing an error code.
      if (action === 'start') {
        const lang = pickLang(request, url.searchParams.get('lang'));
        return callbackPage({
          provider, name: config.name, mode: url.searchParams.get('mode') === 'page' ? 'page' : 'popup',
          back: safeReturn(url.searchParams.get('return')), ok: false, lang,
          error: say(lang, 'not_configured', { name: config.name }),
        }, []);
      }
      return respond(500, { error: 'not_configured' });
    }
    // CSRF: POSTs come only from the app's own pages.
    if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) {
      return respond(403, { error: 'wrong_origin' });
    }
    return route(request, env, provider, config, fetchFn);
  }

  return { handle };
}
