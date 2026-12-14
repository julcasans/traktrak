import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { handle } from '../functions/auth/[[path]].js';

const ORIGIN = 'https://app.traktrak.link';
const env = { COOKIE_KEY: randomBytes(32).toString('base64'), DROPBOX_APP_KEY: 'key', DROPBOX_APP_SECRET: 'secret' };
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
async function signIn(query = '') {
  const started = await handle(get(`/auth/dropbox/start${query}`), env);
  const location = new URL(started.headers.get('Location'));
  const pending = cookiesOf(started).tt_pending.value;
  const seen = {};
  const fetchFn = async (url, options) => {
    Object.assign(seen, { url, body: Object.fromEntries(options.body) });
    return json(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 14400 });
  };
  const state = location.searchParams.get('state');
  const done = await handle(get(`/auth/dropbox/callback?code=c0de&state=${state}`, { tt_pending: pending }), env, fetchFn);
  return { started, location, done, seen, refresh: cookiesOf(done).tt_dropbox?.value };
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
  assert.ok(refresh && !refresh.includes('r1'));
  const data = await pageData(done);
  assert.equal(data.ok, true);
  assert.equal(data.provider, 'dropbox');
  assert.ok(!JSON.stringify(data).includes('a1'), 'no token in the page');
});

test('callback refuses a wrong state, a missing cookie and a denial', async () => {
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
  assert.deepEqual([body.grant_type, body.refresh_token], ['refresh_token', 'r1']);
  assert.ok(cookiesOf(response).tt_dropbox.value);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('token: other origins, no cookie, a revoked grant and an unreachable provider', async () => {
  const { refresh } = await signIn();
  const ok = async () => json(200, { access_token: 'a2', expires_in: 1 });
  assert.equal((await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }, 'https://evil.example'), env, ok)).status, 403);
  assert.equal((await handle(post('/auth/dropbox/token'), env, ok)).status, 401);
  // A cookie for one provider is not accepted as another's.
  assert.equal((await handle(post('/auth/dropbox/token', { tt_dropbox: cookiesOf(await handle(get('/auth/dropbox/start'), env)).tt_pending.value }), env, ok)).status, 401);
  const revoked = await handle(post('/auth/dropbox/token', { tt_dropbox: refresh }), env, async () => json(400, { error: 'invalid_grant' }));
  assert.equal(revoked.status, 401);
  assert.ok(cookiesOf(revoked).tt_dropbox.attrs.includes('Max-Age=0'));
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
  assert.equal((await handle(get('/auth/dropbox/start'), { COOKIE_KEY: env.COOKIE_KEY })).status, 500);
});
