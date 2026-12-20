import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { handle } from '../functions/auth/[[path]].js';

const ORIGIN = 'https://app.traktrak.link';
const env = {
  COOKIE_KEY: randomBytes(32).toString('base64'),
  DROPBOX_APP_KEY: 'key',
  DROPBOX_APP_SECRET: 'secret',
  GOOGLE_CLIENT_ID: 'gid',
  GOOGLE_CLIENT_SECRET: 'gsecret',
  MICROSOFT_CLIENT_ID: 'mid',
  MICROSOFT_CLIENT_SECRET: 'msecret',
};
const b64url = (buf) => buf.toString('base64url');

const cookiesOf = (response) => Object.fromEntries(response.headers.getSetCookie().map((c) => {
  const [pair, ...attrs] = c.split('; ');
  const at = pair.indexOf('=');
  return [pair.slice(0, at), { value: pair.slice(at + 1), attrs }];
}));
const cookieHeader = (cookies) => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const get = (path, cookies = {}) => new Request(`${ORIGIN}${path}`, { headers: { Cookie: cookieHeader(cookies) } });
const post = (path, cookies = {}, origin = ORIGIN) => new Request(`${ORIGIN}${path}`, {
  method: 'POST', headers: { Cookie: cookieHeader(cookies), Origin: origin },
});
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const pageData = async (response) => JSON.parse((await response.text()).match(/id="result">(.*?)<\/script>/s)[1]);

// Runs start and callback; returns the refresh cookie and what the provider received.
async function signIn(query = '', provider = 'dropbox') {
  const started = await handle(get(`/auth/${provider}/start${query}`), env);
  const location = new URL(started.headers.get('Location'));
  const pending = cookiesOf(started).tt_pending.value;
  const seen = {};
  const fetchFn = async (url, options) => {
    Object.assign(seen, { url, body: Object.fromEntries(options.body) });
    // The dot cannot appear in a base64url cookie, so finding 'r.1' there always means a leak.
    return json(200, { access_token: 'a1', refresh_token: 'r.1', expires_in: 14400 });
  };
  const state = location.searchParams.get('state');
  const done = await handle(get(`/auth/${provider}/callback?code=c0de&state=${state}`, { tt_pending: pending }), env, fetchFn);
  return { started, location, done, seen, refresh: cookiesOf(done)[`tt_${provider}`]?.value };
}

test('start sends the user to Dropbox with PKCE, state and an offline token, and a short-lived cookie', async () => {
  const { started, location } = await signIn();
  assert.equal(started.status, 302);
  assert.equal(location.origin + location.pathname, 'https://www.dropbox.com/oauth2/authorize');
  const q = Object.fromEntries(location.searchParams);
  assert.equal(q.client_id, 'key');
  assert.equal(q.redirect_uri, `${ORIGIN}/auth/dropbox/callback`);
  assert.equal(q.code_challenge_method, 'S256');
  assert.equal(q.token_access_type, 'offline');
  assert.ok(q.state.length >= 20 && q.code_challenge.length === 43);
  const cookie = cookiesOf(started).tt_pending;
  for (const attr of ['Max-Age=600', 'Path=/auth', 'HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(cookie.attrs.includes(attr), attr);
  assert.ok(!cookie.value.includes('state'), 'the cookie is encrypted');
});

test('callback exchanges the code with the verifier and secret, and keeps the refresh token in a cookie', async () => {
  const { location, done, seen, refresh } = await signIn();
  assert.equal(seen.url, 'https://api.dropboxapi.com/oauth2/token');
  assert.equal(seen.body.grant_type, 'authorization_code');
  assert.equal(seen.body.code, 'c0de');
  assert.equal(seen.body.client_secret, 'secret');
  assert.equal(b64url(createHash('sha256').update(seen.body.code_verifier).digest()), location.searchParams.get('code_challenge'));
  assert.equal(done.status, 200);
  assert.match(done.headers.get('Content-Security-Policy'), /script-src 'nonce-[\w-]+'/);
  const cookies = cookiesOf(done);
  assert.ok(cookies.tt_pending.attrs.includes('Max-Age=0'));
  assert.ok(refresh && !refresh.includes('r.1'));
  const data = await pageData(done);
  assert.equal(data.ok, true);
  assert.equal(data.provider, 'dropbox');
  assert.ok(!JSON.stringify(data).includes('a1'), 'no token in the page');
});

test('callback refuses a wrong state, a missing cookie and a denial', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const started = await handle(get('/auth/dropbox/start'), env);
  const pending = cookiesOf(started).tt_pending.value;
  const state = new URL(started.headers.get('Location')).searchParams.get('state');
  const never = async () => { throw new Error('must not call the provider'); };
  for (const request of [
    get('/auth/dropbox/callback?code=c&state=other', { tt_pending: pending }),
    get(`/auth/dropbox/callback?code=c&state=${state}`),
    get(`/auth/dropbox/callback?code=c&state=${state}`, { tt_pending: `${pending.slice(0, -2)}AA` }),
    get(`/auth/dropbox/callback?error=access_denied&state=${state}`, { tt_pending: pending }),
  ]) {
    const done = await handle(request, env, never);
    assert.equal((await pageData(done)).ok, false);
    assert.equal(cookiesOf(done).tt_dropbox, undefined);
  }
});

test('failures are logged with the provider\'s reason, and no code, token or secret', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const logged = () => warn.mock.calls.at(-1).arguments.join(' ');
  const started = await handle(get('/auth/onedrive/start'), env);
  const pending = cookiesOf(started).tt_pending.value;
  const state = new URL(started.headers.get('Location')).searchParams.get('state');

  // Microsoft refuses the app's secret when the code is exchanged.
  const refused = async () => json(401, {
    error: 'invalid_client',
    error_description: 'AADSTS7000215: Invalid client secret provided.\r\nTrace ID: 1\r\nCorrelation ID: 2',
  });
  const done = await handle(get(`/auth/onedrive/callback?code=c0de&state=${state}`, { tt_pending: pending }), env, refused);
  assert.equal((await pageData(done)).error, 'OneDrive did not complete the sign-in.');
  assert.equal(logged(), '[auth] onedrive code exchange: HTTP 401 invalid_client AADSTS7000215: Invalid client secret provided.');
  for (const secret of ['c0de', 'msecret', pending]) assert.ok(!logged().includes(secret), secret);

  // The provider sends an error back instead of a code.
  await handle(get(`/auth/onedrive/callback?error=invalid_request&error_description=AADSTS50011%3A%20bad%0Aredirect&state=${state}`, { tt_pending: pending }), env);
  assert.equal(logged(), '[auth] onedrive callback: the provider returned invalid_request AADSTS50011: bad');

  // No pending cookie, as when the sign-in starts on 127.0.0.1 and comes back to localhost.
  await handle(get(`/auth/onedrive/callback?code=c0de&state=${state}`), env);
  assert.match(logged(), /^\[auth\] onedrive callback: no pending sign-in cookie/);

  // A renewal that fails.
  const { refresh } = await signIn('', 'onedrive');
  await handle(post('/auth/onedrive/token', { tt_onedrive: refresh }), env, async () => json(400, { error: 'invalid_grant', error_description: 'AADSTS70000: expired' }));
  assert.equal(logged(), '[auth] onedrive renewal: HTTP 400 invalid_grant AADSTS70000: expired');
  assert.ok(!logged().includes('r.1'));
});

test('the return path stays on this site', async () => {
  for (const [given, back] of [['/add.html?url=x', '/add.html?url=x'], ['//evil.example', '/'], ['https://evil.example', '/'], ['/\\evil', '/']]) {
    const { done } = await signIn(`?mode=page&return=${encodeURIComponent(given)}`);
    const data = await pageData(done);
    assert.equal(data.mode, 'page');
    assert.equal(data.back, back);
  }
});

test('token renews the access token from the cookie and renews the cookie', async () => {
  const { refresh } = await signIn();
  let body;
  const fetchFn = async (url, options) => { body = Object.fromEntries(options.body); return json(200, { access_token: 'a2', expires_in: 14400 }); };
  const response = await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }), env, fetchFn);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { access_token: 'a2', expires_in: 14400 });
  assert.deepEqual([body.grant_type, body.refresh_token], ['refresh_token', 'r.1']);
  assert.ok(cookiesOf(response).tt_dropbox.value);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('token: other origins, no cookie, a revoked grant and an unreachable provider', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { refresh } = await signIn();
  const ok = async () => json(200, { access_token: 'a2', expires_in: 1 });
  assert.equal((await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }, 'https://evil.example'), env, ok)).status, 403);
  assert.equal((await handle(post('/auth/dropbox/token'), env, ok)).status, 401);
  // A cookie for one provider is not accepted as another's.
  assert.equal((await handle(post('/auth/dropbox/token', { tt_dropbox: cookiesOf(await handle(get('/auth/dropbox/start'), env)).tt_pending.value }), env, ok)).status, 401);
  const revoked = await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }), env, async () => json(400, { error: 'invalid_grant' }));
  assert.equal(revoked.status, 401);
  assert.ok(cookiesOf(revoked).tt_dropbox.attrs.includes('Max-Age=0'));
  // A refused app secret is our problem, not the user's: the cookie stays.
  const badSecret = await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }), env, async () => json(401, { error: 'invalid_client' }));
  assert.equal(badSecret.status, 500);
  assert.equal(cookiesOf(badSecret).tt_dropbox, undefined);
  const down = await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }), env, async () => { throw new TypeError('fetch failed'); });
  assert.equal(down.status, 502);
});

test('revoke revokes at Dropbox and clears the cookie', async () => {
  const { refresh } = await signIn();
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push([url, options.headers.Authorization ?? null]);
    return url.endsWith('/oauth2/token') ? json(200, { access_token: 'a3', expires_in: 14400 }) : new Response('null');
  };
  const response = await handle(post('/auth/dropbox/revoke', { tt_dropbox: refresh }), env, fetchFn);
  assert.deepEqual(await response.json(), { revoked: true });
  assert.deepEqual(calls[1], ['https://api.dropboxapi.com/2/auth/token/revoke', 'Bearer a3']);
  assert.ok(cookiesOf(response).tt_dropbox.attrs.includes('Max-Age=0'));
});

test('unknown routes and a broker without secrets', async () => {
  assert.equal((await handle(get('/auth/nope/start'), env)).status, 404);
  assert.equal((await handle(get('/auth/dropbox/token'), env)).status, 404);
  assert.equal((await handle(get('/auth/toString/start'), env)).status, 404);
  // The sign-in window explains it; the other endpoints answer with an error code.
  const unset = await handle(get('/auth/google/start'), { COOKIE_KEY: env.COOKIE_KEY });
  assert.equal(unset.status, 200);
  assert.deepEqual([(await pageData(unset)).ok, (await pageData(await handle(get('/auth/google/start'), { COOKIE_KEY: env.COOKIE_KEY }))).error],
    [false, 'Signing in to Google Drive is not set up on this server.']);
  assert.equal((await handle(post('/auth/google/token'), { COOKIE_KEY: env.COOKIE_KEY })).status, 500);
});

test('Google: drive.file only, offline access, and a consent screen that returns a refresh token', async () => {
  const { location, seen, refresh } = await signIn('', 'google');
  assert.equal(location.origin + location.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = Object.fromEntries(location.searchParams);
  assert.deepEqual([q.client_id, q.scope, q.access_type, q.prompt, q.code_challenge_method],
    ['gid', 'https://www.googleapis.com/auth/drive.file', 'offline', 'consent', 'S256']);
  assert.equal(q.redirect_uri, `${ORIGIN}/auth/google/callback`);
  assert.equal(seen.url, 'https://oauth2.googleapis.com/token');
  assert.equal(seen.body.client_secret, 'gsecret');
  // Revoking sends the access token to Google, which also revokes the refresh token.
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push([url, Object.fromEntries(options.body)]);
    return url.endsWith('/token') ? json(200, { access_token: 'g2', expires_in: 3599 }) : new Response('');
  };
  const response = await handle(post('/auth/google/revoke', { tt_google: refresh }), env, fetchFn);
  assert.deepEqual(await response.json(), { revoked: true });
  assert.deepEqual(calls[1], ['https://oauth2.googleapis.com/revoke', { token: 'g2' }]);
});

test('Microsoft: app folder scope, the scope again on renewal, a rotated refresh token, and no revoke endpoint', async () => {
  const { location, seen, refresh } = await signIn('', 'onedrive');
  assert.equal(location.origin + location.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  const scope = 'offline_access Files.ReadWrite.AppFolder User.Read';
  assert.equal(location.searchParams.get('scope'), scope);
  assert.equal(seen.url, 'https://login.microsoftonline.com/common/oauth2/v2.0/token');
  assert.equal(seen.body.scope, scope);
  let body;
  const rotate = async (url, options) => { body = Object.fromEntries(options.body); return json(200, { access_token: 'm2', refresh_token: 'r2', expires_in: 3600 }); };
  const renewed = await handle(post('/auth/onedrive/token', { tt_onedrive: refresh }), env, rotate);
  assert.deepEqual([body.grant_type, body.refresh_token, body.scope], ['refresh_token', 'r.1', scope]);
  // The new cookie holds the new refresh token.
  const next = cookiesOf(renewed).tt_onedrive.value;
  await handle(post('/auth/onedrive/token', { tt_onedrive: next }), env, rotate);
  assert.equal(body.refresh_token, 'r2');
  const calls = [];
  const response = await handle(post('/auth/onedrive/revoke', { tt_onedrive: next }), env, async (url) => {
    calls.push(url);
    return json(200, { access_token: 'm3', expires_in: 3600 });
  });
  assert.deepEqual(await response.json(), { revoked: false });
  assert.equal(calls.length, 1, 'only the renewal');
  assert.ok(cookiesOf(response).tt_onedrive.attrs.includes('Max-Age=0'));
});

test('the log never carries an email address a provider put in its message', async () => {
  const lines = [];
  const { warn } = console;
  console.warn = (line) => lines.push(line);
  try {
    const { refresh } = await signIn('', 'onedrive');
    await handle(post('/auth/onedrive/token', { tt_onedrive: refresh }), env, async () => json(400, {
      error: 'invalid_grant', error_description: "AADSTS50020: User account 'ana.b@example.com' does not exist",
    }));
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(lines, ["[auth] onedrive renewal: HTTP 400 invalid_grant AADSTS50020: User account '<account>' does not exist"]);
});

test('every answer of the broker carries the security headers', async () => {
  for (const response of [await handle(get('/auth/dropbox/start'), env), await handle(get('/auth/nope/start'), env)]) {
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(response.headers.get('Strict-Transport-Security'), /max-age=\d{7,}/);
  }
});

test('the sign-in window speaks the language of the page, or the browser\'s when the cookie is gone', async () => {
  const { done } = await signIn('?lang=es');
  assert.match(await done.text(), /<html lang="es">[^]*Conectado a Dropbox[^]*Volver a TrakTrak/);
  const request = new Request(`${ORIGIN}/auth/dropbox/callback`, { headers: { 'Accept-Language': 'es-MX,es;q=0.9' } });
  const lost = await pageData(await handle(request, env));
  assert.match(lost.error, /No se pudo completar/);
  assert.equal(lost.lang, undefined);
  const off = await handle(get('/auth/dropbox/start?lang=es'), {});
  assert.match((await pageData(off)).error, /no está configurado/);
  const odd = await (await signIn('?lang="><script>')).done.text();
  assert.match(odd, /<html lang="en">/);
});
