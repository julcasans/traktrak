# Dropbox: the app, its keys and the token broker

Status: guide, 2026-12-14. Explains step 2 of `user-storage-spec.md` §15 for someone new to OAuth: what the Dropbox app is, how to create it, where `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` come from, and how the page, the broker and Dropbox talk to each other. Written in English to match the other specs.

---

## 1. The short version

- **There is one Dropbox app, and it is ours: TrakTrak.** We register it once in Dropbox's App Console. Users never create an app, never see a key and never copy anything.
- **`DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` identify that app**, not any user. Think of them as the app's own username and password at Dropbox. There is one pair for the whole product.
- **A user only clicks "Dropbox", signs in to Dropbox and clicks "Allow".** Dropbox then creates `Apps/TrakTrak/` in *that user's* Dropbox, and TrakTrak can read and write only inside it.
- **What is per user is a token**, the refresh token Dropbox hands out when the user clicks Allow. It lives in an encrypted cookie in that user's browser, never in our configuration and never on a server.

```
            once, by us                                 per user, per browser
 ┌──────────────────────────────┐        ┌────────────────────────────────────────────┐
 │ Dropbox App Console          │        │ "Connect Dropbox" → sign in → Allow         │
 │   app "TrakTrak"             │        │   → refresh token in an HttpOnly cookie     │
 │   App key    (public)        │        │   → Apps/TrakTrak/links.json in their own   │
 │   App secret (server only)   │        │     Dropbox                                 │
 └──────────────────────────────┘        └────────────────────────────────────────────┘
```

---

## 2. Words you will meet

| Term | What it is here |
|---|---|
| **OAuth 2** | The standard way for an app to get permission to a user's account *without ever seeing the user's password*. The user types their password only on dropbox.com. |
| **App key** (client ID) | Public identifier of TrakTrak at Dropbox. It appears in the sign-in URL, so it is not a secret. |
| **App secret** (client secret) | Proves to Dropbox that a request really comes from TrakTrak. Only the broker knows it. Anyone holding it could pretend to be TrakTrak, so it never goes in the repository or the browser. |
| **Redirect URI** | Where Dropbox sends the user back after they click Allow: `https://app.traktrak.link/auth/dropbox/callback`. Dropbox refuses any address not registered in the App Console, so a stolen app key cannot send users' codes to another site. |
| **Authorization code** | A one-time, short-lived code Dropbox puts in the redirect. On its own it is useless: it must be exchanged, with the app secret, for tokens. |
| **PKCE** (code verifier and code challenge) | An extra lock on the code. The broker invents a random *verifier*, sends Dropbox only its SHA-256 hash (the *challenge*), and later must show the verifier to exchange the code. A code intercepted on the way is worthless without it. |
| **state** | A random value sent to Dropbox and expected back unchanged. It proves the redirect answers a sign-in this browser started, not one forged by another site. |
| **Access token** | What the page sends with each Dropbox API call (`Authorization: Bearer …`). Dropbox's last about 4 hours. |
| **Refresh token** | A long-lived token used only to get new access tokens. Dropbox's last until the user or the app revokes them. Requested with `token_access_type=offline`. |
| **Scope** | A permission the app asks for, such as `files.content.write`. Set in the App Console's Permissions tab. |
| **App folder** | An access type: the app sees only `Apps/<app folder name>/` in each user's Dropbox, and paths in the API are relative to it (our file is `/links.json`). |
| **Token broker** | Our small server function at `/auth/*` (`functions/auth/[[path]].js`). It does the steps that need the app secret, and nothing else. |

---

## 3. Who holds what

| Item | Where it lives | Who can read it |
|---|---|---|
| App key | App Console; `DROPBOX_APP_KEY` in the broker's environment | Anyone (it is in the sign-in URL) |
| App secret | App Console; `DROPBOX_APP_SECRET` in the broker's environment (Cloudflare encrypted variable, or `.dev.vars` locally) | Only the broker |
| `COOKIE_KEY` | Broker environment only | Only the broker |
| Refresh token | Cookie `tt_dropbox` in the user's browser, encrypted with `COOKIE_KEY`, `HttpOnly` | Only the broker can decrypt it; page scripts cannot even see it |
| Access token | Page memory and `sessionStorage` (`traktrak.token.dropbox`) | The page, for up to about 4 hours |
| "This browser uses Dropbox" | `localStorage` key `traktrak.connection` | The page |
| The reading list | `Apps/TrakTrak/links.json` in the user's Dropbox | The user, and the page while it holds an access token. **Never the broker.** |

---

## 4. Create the Dropbox app (once)

You need a normal Dropbox account; the app will belong to it. Use an account you will keep, because the app cannot be moved to another account.

### 4.1 Create it

1. Open the App Console: <https://www.dropbox.com/developers/apps> and click **Create app**.
2. **Choose an API:** *Scoped access*.
3. **Type of access:** *App folder*. ⚠️ This choice is permanent. Changing it later means a new app, new keys and every user connecting again.
4. **Name your app:** `TrakTrak`. Names are unique across Dropbox and may not contain "Dropbox". If it is taken, use another name; you can still set the folder name in the next step.
5. Accept the terms and click **Create app**. You land on the app's **Settings** tab.

### 4.2 Settings tab

| Field | What to do |
|---|---|
| **App folder name** | Make sure it says `TrakTrak`; click *Change* otherwise. This is the folder users will see under `Apps/`, and the folder link in Settings (`docs/store.js`, `folderUrl`) assumes it. |
| **App key** | Copy it: this is `DROPBOX_APP_KEY`. |
| **App secret** | Click **Show**, copy it: this is `DROPBOX_APP_SECRET`. Paste it only into `.dev.vars` or Cloudflare. If it ever leaks, generate a new one there and update the broker (§8). |
| **OAuth 2 → Redirect URIs** | Add each address exactly, one at a time, clicking **Add**:<br>`http://localhost:8788/auth/dropbox/callback` (local development)<br>`https://app.traktrak.link/auth/dropbox/callback` (production) |
| **OAuth 2 → Allow public clients (Implicit Grant & PKCE)** | Not needed: the broker is a confidential client (it has the secret). Leave it as it is; turning it off is fine too. |
| **Development users** | New apps can be linked **only to your own Dropbox account**. To let others test, click **Enable additional users** (up to 500). See §4.5. |

### 4.3 Permissions tab

Tick these scopes, then click **Submit** at the bottom (nothing is saved until you do):

| Scope | Why |
|---|---|
| `account_info.read` | Settings shows who is connected (`users/get_current_account`). Usually ticked already. |
| `files.metadata.read` | Required by the content scopes; usually ticked already. |
| `files.content.read` | Read `links.json` (`files/download`). |
| `files.content.write` | Write `links.json` (`files/upload`). |

Set the scopes **before** real users connect. Dropbox keeps each grant as it was given: a scope added later reaches a user only after they disconnect and connect again. The broker does not send a `scope` parameter, so Dropbox grants every scope ticked here.

### 4.4 Branding tab

Optional now, required for production: app icon (`site/logo/`, 64 and 256 pixels; use the size the form asks for), website (`https://traktrak.link`), privacy policy URL (`https://traktrak.link/privacy`). This is what users see on the Allow screen.

### 4.5 Development and production status

**Both are free.** Production status is a one-time review by Dropbox, not a paid plan: Dropbox charges nothing for API access, per user or per request. Each user's list takes space in *their own* Dropbox quota, so there is no storage cost for us either. What changes at 50 users is a deadline for the review, not a price.

- **Development** (the starting state): only your account, or up to 500 accounts once you click *Enable additional users*. When 50 accounts are linked, you have two weeks to obtain production status, or new users can no longer connect.
- **Production:** click **Apply for production** on the app's page. Dropbox reviews that the app uses the narrowest access it needs (App folder helps), follows the branding guide, and has a privacy policy. This is part of step 5 (Launch) of `user-storage-spec.md` §15.

---

## 5. Put the keys where the broker reads them

### 5.1 Local development

```bash
cp .dev.vars.example .dev.vars
```

Then fill in `.dev.vars` (it is in `.gitignore`):

```
COOKIE_KEY=<32 random bytes, base64>
DROPBOX_APP_KEY=<App key from §4.2>
DROPBOX_APP_SECRET=<App secret from §4.2>
```

Generate `COOKIE_KEY` with:

```bash
node -e "console.log(crypto.randomBytes(32).toString('base64'))"
```

Run page and broker together, then open <http://localhost:8788> (use `localhost`, not `127.0.0.1`: browsers accept the broker's `Secure` cookie on `http://localhost` only, and the redirect URI must match exactly):

```bash
node scripts/dev.mjs
```

`scripts/dev.mjs` re-reads `.dev.vars` on every request, so editing it needs no restart.

### 5.2 Production (Cloudflare Pages)

In the Cloudflare dashboard: the Pages project → **Settings** → **Variables and Secrets** → add `COOKIE_KEY`, `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` as **encrypted** values for the Production environment, then redeploy. Use a **different** `COOKIE_KEY` from the local one.

### 5.3 What `COOKIE_KEY` is for

It is not a Dropbox value. It is our own key to encrypt the refresh-token cookie (AES-GCM), so the cookie is unreadable and cannot be forged by anyone, including the user's own browser extensions. Rules:

- Generate it once per environment and keep it. **Changing it disconnects every user** (their cookies no longer decrypt, and they must connect again).
- If it leaks, change it anyway: the cost is one reconnect per user.

---

## 6. The flows, step by step

### 6.1 Connecting (once per browser)

```mermaid
sequenceDiagram
    autonumber
    participant P as Page (app.traktrak.link)
    participant W as Popup window
    participant B as Broker (/auth/dropbox/*)
    participant D as Dropbox

    P->>W: click "Dropbox" → window.open("/auth/dropbox/start?mode=popup")
    W->>B: GET /auth/dropbox/start
    B->>B: new state + PKCE verifier; encrypt both into cookie tt_pending (10 min)
    B-->>W: 302 to dropbox.com/oauth2/authorize?client_id=APP_KEY&redirect_uri=…&state&code_challenge&token_access_type=offline
    W->>D: user signs in (if needed) and clicks Allow
    D-->>W: 302 to /auth/dropbox/callback?code=…&state=…
    W->>B: GET /auth/dropbox/callback (browser sends tt_pending)
    B->>B: check state matches the cookie
    B->>D: POST /oauth2/token (code, verifier, APP_KEY, APP_SECRET)
    D-->>B: access token + refresh token
    B-->>W: HTML page; Set-Cookie tt_dropbox = encrypted refresh token; tt_pending cleared
    W->>W: localStorage traktrak.connection = {provider: "dropbox"}
    W->>P: BroadcastChannel "traktrak-auth": {provider, ok: true}; window closes
    P->>B: POST /auth/dropbox/token (see 6.2), then loads the list
```

Notes:

- The access token from step 11 is not passed to the page; the page asks for one right after (step 14). One code path for "get a token" is simpler than two.
- The popup answers on a `BroadcastChannel`, not through `window.opener`: dropbox.com may cut the link between the popup and the page (Cross-Origin-Opener-Policy). Both are on our origin, so the channel works either way.
- **Popup blocked:** the page goes to `/auth/dropbox/start?mode=page&return=<current path>` itself, and the callback page sends it back to that path. `return` must be a path on our site; anything else becomes `/`.
- **The user clicks Cancel at Dropbox:** Dropbox redirects with `error=access_denied`; the popup reports "Access to Dropbox was not allowed."

### 6.2 Every visit: getting an access token

```mermaid
sequenceDiagram
    participant P as Page
    participant B as Broker
    participant D as Dropbox
    P->>B: POST /auth/dropbox/token (browser sends tt_dropbox; Origin: app origin)
    B->>B: decrypt the refresh token
    B->>D: POST /oauth2/token grant_type=refresh_token (+ APP_KEY, APP_SECRET)
    D-->>B: access token, expires_in ≈ 14400 s
    B-->>P: {access_token, expires_in}; tt_dropbox set again (lifetime renewed)
    P->>D: Dropbox API calls with Authorization: Bearer <access token>
```

- `docs/auth.js` keeps the token in memory and `sessionStorage` and asks again a minute before it expires. Several requests at once share one renewal.
- If Dropbox answers a call with `401`, the store asks for a fresh token once and repeats the call (`docs/store.js`).
- If the broker answers `401` (no cookie, or the user revoked access at dropbox.com), the page forgets the connection and shows the Connect button again.

### 6.3 Reading and saving the list

The page talks to Dropbox directly; the broker is not involved.

| Step | Request | Notes |
|---|---|---|
| Read | `POST content.dropboxapi.com/2/files/download`, header `Dropbox-API-Arg: {"path":"/links.json"}` | Body is the file; header `Dropbox-API-Result` carries its `rev` (version). A `409` with `path/not_found` means no file yet: the list starts empty. |
| Write (file exists) | `POST content.dropboxapi.com/2/files/upload`, `Dropbox-API-Arg: {"path":"/links.json","mode":{".tag":"update","update":"<rev>"},"strict_conflict":true,"autorename":false,"mute":true}` | Saves only if the file is still at `rev`. Otherwise `409 path/conflict/…`, and `commit` reads again, reapplies the change and retries (up to 5 times). |
| Write (first save) | Same, with `"mode":{".tag":"add"}` | Fails with a conflict if another browser created the file meanwhile. |
| Who am I | `POST api.dropboxapi.com/2/users/get_current_account` | Name and email for Settings. |

Each save also appends a random ID to the file's `writes` list (the write log of `user-storage-spec.md` §3.2.1).

### 6.4 Disconnecting

```mermaid
sequenceDiagram
    participant P as Page
    participant B as Broker
    participant D as Dropbox
    P->>B: POST /auth/dropbox/revoke
    B->>D: POST /oauth2/token (refresh → access token)
    B->>D: POST /2/auth/token/revoke (Bearer access token)
    Note over D: revokes the access token and the refresh token it came from
    B-->>P: {revoked: true}; tt_dropbox cleared
    P->>P: forget traktrak.connection and the cached token
```

The list stays in the user's Dropbox. A user can also remove TrakTrak at dropbox.com → Settings → Connected apps; the next token request then returns `401` and the page shows Connect again.

---

## 7. Broker API reference

All responses carry `Cache-Control: no-store`. Cookies are `Path=/auth; HttpOnly; Secure; SameSite=Lax`, so the browser sends them only to the broker, and page scripts cannot read them.

### `GET /auth/dropbox/start`

| | |
|---|---|
| Query | `mode=popup` (default) or `page`; `return=<path on this site>` (used with `page`, default `/`) |
| Does | Creates `state` and a PKCE verifier, stores them with `mode` and `return` in the encrypted cookie `tt_pending` (10 minutes) |
| Answers | `302` to `https://www.dropbox.com/oauth2/authorize` with `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256`, `token_access_type=offline` |

### `GET /auth/dropbox/callback`

| | |
|---|---|
| Query (from Dropbox) | `code` and `state`, or `error` |
| Does | Checks `state` against `tt_pending`; exchanges the code at `https://api.dropboxapi.com/oauth2/token` with the verifier and the app secret; stores the refresh token encrypted in `tt_dropbox` (400 days, renewed on use); clears `tt_pending` |
| Answers | `200` HTML page. Its script records the connection in `localStorage` and either tells the page through `BroadcastChannel("traktrak-auth")` and closes (`popup`), or goes back to `return` (`page`). The page never contains a token. Its own CSP allows only its one script (nonce). |
| Failures | Same page with `ok: false` and a message: expired or foreign sign-in (bad `state`, no or tampered cookie), access denied, Dropbox unreachable, exchange refused |

### `POST /auth/dropbox/token`

| | |
|---|---|
| Requires | `Origin` header equal to the app's origin (else `403 {"error":"wrong_origin"}`); cookie `tt_dropbox` |
| Answers | `200 {"access_token": "…", "expires_in": 14400}` and a renewed `tt_dropbox` |
| Failures | `401 {"error":"not_connected"}`: no cookie, or Dropbox refused the refresh token (then the cookie is cleared)<br>`502 {"error":"provider_unreachable"}` or `{"error":"provider_error"}` |

### `POST /auth/dropbox/revoke`

| | |
|---|---|
| Requires | Same `Origin` check |
| Does | Gets an access token from the cookie, calls `https://api.dropboxapi.com/2/auth/token/revoke`, clears `tt_dropbox` |
| Answers | `200 {"revoked": true}` or `{"revoked": false}` (nothing to revoke, or Dropbox did not answer); the cookie is cleared either way |

### Any route

- Unknown provider or path: `404 {"error":"not_found"}`.
- Missing `COOKIE_KEY`, `DROPBOX_APP_KEY` or `DROPBOX_APP_SECRET`: `500 {"error":"not_configured"}`. The page then says "Signing in to Dropbox is not set up on this server."

---

## 8. Security, in plain words

- **The user's Dropbox password never touches TrakTrak.** It is typed only on dropbox.com.
- **The app secret stays on the server.** Without it, a refresh token cannot be used by anyone else, even if the cookie were copied.
- **The refresh token is out of reach of page scripts** (`HttpOnly`), so a script injected into the page could use, at most, the current access token for a few hours, and only inside `Apps/TrakTrak/`.
- **The broker never sees the list.** It handles codes and tokens in transit and stores nothing; logs are limited to path and status (`scripts/dev.mjs` prints exactly that).
- **CSRF:** `POST` endpoints accept only requests whose `Origin` is our own site; the callback accepts only a `state` it issued to this browser, within 10 minutes.
- **Regenerating the app secret** in the App Console invalidates the old one at once, so the broker cannot renew any token until it has the new value: update the Cloudflare variable right after regenerating. Dropbox does not say whether existing refresh tokens survive the change; check with your own account, and expect users to reconnect if they do not.

---

## 9. When something goes wrong

| Symptom | Likely cause | Fix |
|---|---|---|
| Dropbox shows "Invalid redirect_uri" | The callback address is not registered exactly (scheme, host, port, path) | Add it under Settings → OAuth 2 → Redirect URIs (§4.2) |
| Popup or page shows `{"error":"not_configured"}`, or "not set up on this server" | `.dev.vars` (or the Cloudflare variables) are missing or empty | §5 |
| Connected, but every load says "no longer connected" | Opened at `127.0.0.1` instead of `localhost`, so the cookie was not kept; or `COOKIE_KEY` changed | Use `http://localhost:8788`; keep `COOKIE_KEY` stable |
| Another person cannot connect | App in development with only your account enabled | Settings → **Enable additional users** (§4.5) |
| Reads work, saves fail with a scope error (`missing_scope`) | `files.content.write` was not ticked, or ticked after this user connected | Tick it, click **Submit**, then Disconnect and connect again |
| "The sign-in could not be completed (it expired or was started elsewhere)" | More than 10 minutes on the Dropbox page, or the callback opened in another browser | Start again |
| Nothing happens after clicking Dropbox | Popup blocked and the fallback did not run, or the popup is behind the window | Allow popups for the site, or look for the window |

---

## 10. Checklist

- [x] App created: Scoped access, **App folder**, folder name `TrakTrak` (§4.1–4.2)
- [ ] Confirm scopes `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write`, **Submit** (§4.3)
- [x] Redirect URI for `localhost:8788` (§4.2)
- [ ] Redirect URI for `app.traktrak.link` (§4.2): check before deploying
- [x] `.dev.vars` filled in; `node scripts/dev.mjs`; sign-in works
- [ ] Add a link, see `Apps/TrakTrak/links.json` in Dropbox
- [ ] Before inviting testers: **Enable additional users** (§4.5)
- [ ] Before launch: branding, privacy policy, **Apply for production**, Cloudflare variables with a new `COOKIE_KEY` (§4.4–4.5, §5.2)

Sources: [Dropbox OAuth guide](https://developers.dropbox.com/oauth-guide), [Dropbox developer guide: permissions and production approval](https://www.dropbox.com/developers/reference/developer-guide), [Getting started: the App Console](https://www.dropbox.com/developers/reference/getting-started), [HTTP API reference](https://www.dropbox.com/developers/documentation/http/documentation).
