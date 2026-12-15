# Google Drive: the app, its keys and the token broker

Status: guide, 2026-12-14. Explains the Google Drive part of step 3 of `user-storage-spec.md` §15: what the Google OAuth client is, how to create it, where `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` come from, and how the page, the broker and Google Drive talk to each other. It follows the shape of `dropbox-spec.md`; words such as *redirect URI*, *PKCE*, *state*, *refresh token* and *token broker* are explained there (§2), and `COOKIE_KEY` too (§5.3).

---

## 1. The short version

- **There is one Google OAuth client, and it is ours: TrakTrak.** We create it once in a Google Cloud project. Users never create anything and never copy a key.
- **`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` identify that client**, not any user. One pair for the whole product.
- **A user only clicks "Google Drive", signs in to Google and allows access.** TrakTrak asks for the scope `drive.file`: it can see only the files it created itself, not the rest of the user's Drive. On the first save it creates `My Drive/TrakTrak/links.json`.
- **What is per user is a refresh token**, kept encrypted in an `HttpOnly` cookie in that user's browser, as for Dropbox.

```
            once, by us                                   per user, per browser
 ┌─────────────────────────────────┐      ┌──────────────────────────────────────────────┐
 │ Google Cloud project "TrakTrak" │      │ "Google Drive" → sign in → Continue/Allow     │
 │   Google Drive API enabled      │      │   → refresh token in an HttpOnly cookie       │
 │   OAuth client (Web app)        │      │   → My Drive/TrakTrak/links.json, created by  │
 │     Client ID     (public)      │      │     TrakTrak in their own Drive               │
 │     Client secret (server only) │      └──────────────────────────────────────────────┘
 └─────────────────────────────────┘
```

---

## 2. What is different from Dropbox

| | Dropbox | Google Drive |
|---|---|---|
| Where you register | App Console | Google Cloud console → **Google Auth Platform** |
| Permission | App folder access type | Scope `drive.file`: only files the app created (or the user opened with it) |
| The folder | Created by Dropbox at `Apps/TrakTrak` | Created by TrakTrak at `My Drive/TrakTrak` on the first save. The user may move or rename it: TrakTrak finds it by a hidden app property, not by name |
| An API to switch on | No | **Yes: Google Drive API**, or every call fails with `403 accessNotConfigured` |
| Access token | About 4 hours | About 1 hour |
| Refresh token | Until revoked | Until revoked, or unused for 6 months. **Only 7 days while the app is in Testing** (§4.5). At most 100 per Google account for our client: connecting a 101st browser silently ends the oldest one |
| Getting a refresh token | `token_access_type=offline` | `access_type=offline` **and** `prompt=consent`; without the second, Google gives one only the first time |
| Revoking | `/2/auth/token/revoke` | `https://oauth2.googleapis.com/revoke` |
| Secret | Visible in the App Console | **Shown once, when the client is created.** Copy it then; later you can only add a new one |

---

## 3. Who holds what

| Item | Where it lives | Who can read it |
|---|---|---|
| Client ID | Google Auth Platform → Clients; `GOOGLE_CLIENT_ID` in the broker's environment | Anyone (it is in the sign-in URL) |
| Client secret | `GOOGLE_CLIENT_SECRET` in the broker's environment (Cloudflare encrypted variable, or `.dev.vars` locally) | Only the broker |
| Refresh token | Cookie `tt_google`, encrypted with `COOKIE_KEY`, `HttpOnly` | Only the broker can decrypt it |
| Access token | Page memory and `sessionStorage` (`traktrak.token.google`) | The page, for about an hour |
| "This browser uses Google Drive" | `localStorage` key `traktrak.connection` | The page |
| Folder and file IDs | Page memory only, found again on each visit | The page |
| The reading list | `links.json` in the `TrakTrak` folder of the user's Drive | The user, and the page while it holds an access token. **Never the broker.** |

---

## 4. Create the Google client (once)

Use a Google account you will keep; the project belongs to it. A personal Gmail account is fine. With a Google Workspace account, choose *External* anyway (§4.2), or only people in your organisation could connect.

### 4.1 The project and the Drive API

1. Open <https://console.cloud.google.com/> and create a project (top bar → project picker → **New project**). Name: `TrakTrak`. No organisation and no billing account are needed.
2. With the project selected, open **APIs & Services → Library**, search **Google Drive API**, open it and click **Enable**.

### 4.2 Google Auth Platform: branding and audience

Open **Google Auth Platform** (<https://console.cloud.google.com/auth/overview>). The first time, it offers **Get started**:

| Step | What to enter |
|---|---|
| **App information** | App name `TrakTrak`; user support email: your address |
| **Audience** | **External** (anyone with a Google account). *Internal* is only for a Workspace organisation's own users |
| **Contact information** | Your email address |
| **Finish** | Accept the user data policy and click **Create** |

Then, under **Branding**, the optional fields for now, required before launch (§4.5): app logo (`site/logo/traktrak-120.png`), application home page `https://traktrak.link`, privacy policy `https://traktrak.link/privacy`, terms `https://traktrak.link/terms`, and **Authorised domains** → `traktrak.link`.

### 4.3 Data Access: the scope

**Data Access → Add or remove scopes →** find `.../auth/drive.file` ("See, edit, create and delete only the specific Google Drive files you use with this app"), tick it, **Update**, then **Save**.

Google lists `drive.file` as *non-sensitive*: no security assessment, only the basic brand verification of §4.5. The broker sends this scope in the sign-in URL (`functions/auth/[[path]].js`), so declaring it here does not change what users see in Testing, but verification checks that the two match. Do not add the broad `drive` scope: it is *restricted* and needs a paid security assessment.

### 4.4 Clients: the client ID and secret

**Clients → Create client:**

| Field | Value |
|---|---|
| Application type | **Web application** |
| Name | `TrakTrak broker` (only you see it) |
| Authorised JavaScript origins | Leave empty: the page never talks to Google's sign-in directly |
| **Authorised redirect URIs** | `http://localhost:8788/auth/google/callback` (local development)<br>`https://app.traktrak.link/auth/google/callback` (production) |

Click **Create**. A window shows the **Client ID** (`GOOGLE_CLIENT_ID`, ends in `.apps.googleusercontent.com`) and the **Client secret** (`GOOGLE_CLIENT_SECRET`). ⚠️ **Copy the secret now** (or download the JSON): Google does not show it again. If you lose it, open the client, **Add secret**, update the broker, then delete the old one.

Redirect URIs must match exactly, and Google accepts plain `http` only for `localhost`. Changes can take a few minutes to apply.

### 4.5 Testing and production

**Audience → Publishing status:**

- **Testing** (the starting state): only the accounts listed under **Test users** can connect (up to 100). Add yourself and any testers there. ⚠️ In Testing, **refresh tokens expire after 7 days**: every connected browser then shows "no longer connected" and needs one click to connect again. Expected during development, not a bug.
- **In production:** click **Publish app**. With only `drive.file`, Google does not require the sensitive-scope review. Until the brand is verified, the consent screen may show the app as unverified and limit how it shows the name and logo; submit **Verification Center → brand verification** (verified domain `traktrak.link` in Google Search Console, home page and privacy policy on that domain). This is part of step 5 (Launch) of `user-storage-spec.md` §15.

**Cost:** none. The Drive API has no charge, the project needs no billing account, and each list takes space in the user's own Drive quota.

---

## 5. Put the keys where the broker reads them

Local: add to `.dev.vars` (see `.dev.vars.example`; `COOKIE_KEY` is shared by all providers):

```
GOOGLE_CLIENT_ID=<Client ID from §4.4>
GOOGLE_CLIENT_SECRET=<Client secret from §4.4>
```

Then **restart** `node scripts/dev.mjs` (the server reads `.dev.vars` on each request, but loads the broker code only at start) and open <http://localhost:8788>, with `localhost`, not `127.0.0.1`.

Production: Cloudflare Pages → the project → **Settings → Variables and Secrets** → `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as encrypted values, then redeploy.

---

## 6. The flows

### 6.1 Connecting (once per browser)

The same sequence as Dropbox (`dropbox-spec.md` §6.1), with these addresses and parameters:

| Step | Google |
|---|---|
| Consent page | `https://accounts.google.com/o/oauth2/v2/auth` with `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256`, `scope=https://www.googleapis.com/auth/drive.file`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=false` |
| What the user sees | Choose an account; in Testing, a warning that the app is unverified (**Continue**); then the permission "See, edit, create and delete only the specific Google Drive files you use with this app" (**Continue**) |
| Code exchange | `POST https://oauth2.googleapis.com/token` with the code, the PKCE verifier, client ID and secret |
| Cookie | `tt_google` |

`prompt=consent` makes Google show the permission screen on every connect. Without it, a user who connected before would get no refresh token in a second browser.

### 6.2 Every visit: getting an access token

`POST /auth/google/token` → the broker sends `grant_type=refresh_token` to `https://oauth2.googleapis.com/token` → `{access_token, expires_in ≈ 3599}`. Google does not rotate the refresh token. As for Dropbox, a `401` from Drive makes the page renew once and repeat; a `401` from the broker shows Connect again.

### 6.3 Reading and saving the list

The page talks to Drive directly (`docs/store.js`, `createDriveAdapter`). Drive's `v3` API ignores `If-Match`, so the version and the write go through `v2` (`user-storage-spec.md` §3.2, spike results in §12).

| Step | Request | Notes |
|---|---|---|
| Find the file | `GET /drive/v3/files?q=appProperties has { key='traktrak' and value='list' } and trashed = false&orderBy=createdTime` | Finds it wherever the user moved it, under any name. None: the list starts empty |
| Read the version | `GET /drive/v2/files/{id}?fields=etag,labels/trashed` | **First**, so a write in between causes a false conflict (one retry), never a lost change |
| Read the content | `GET /drive/v3/files/{id}?alt=media` | |
| Write | `PUT /upload/drive/v2/files/{id}?uploadType=media` with `If-Match: <etag>` | `412` → conflict: `commit` reads again and retries. The page refuses to send an etag that is missing or contains `*` (`If-Match: *` would make the write unconditional) |
| First save | Folder: `POST /drive/v3/files` (`mimeType` folder, `appProperties: {traktrak: "folder"}`). File: `POST /upload/drive/v3/files?uploadType=multipart` with the metadata (`appProperties: {traktrak: "list"}`) and the content in one request | Then the file is listed again: if another browser created one at the same moment, both keep the **oldest**; the newer one goes to the trash and its change is saved into the kept file |
| Who am I | `GET /drive/v3/about?fields=user(displayName,emailAddress)` | For Settings |
| Folder link | `https://drive.google.com/drive/folders/{folder id}` | Settings |

Each save also appends its ID to the file's `writes` list, and the page checks two seconds later that the ID is still there (`user-storage-spec.md` §3.2.1). If Google ever stopped honouring `If-Match`, that check would repair the lost change.

### 6.4 Disconnecting

`POST /auth/google/revoke` → the broker gets an access token from the cookie and posts it to `https://oauth2.googleapis.com/revoke`, which ends that access token and the refresh token it came from. The cookie is cleared. The list stays in Drive.

A user can also remove TrakTrak at <https://myaccount.google.com/connections>: every browser then shows Connect again. Files TrakTrak created stay in their Drive.

---

## 7. Broker API

Exactly as in `dropbox-spec.md` §7, with `google` in the path (`/auth/google/start`, `/callback`, `/token`, `/revoke`) and these differences:

- `start` redirects to `accounts.google.com` with the parameters of §6.1.
- `revoke` calls `https://oauth2.googleapis.com/revoke`.
- Missing `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET`: `start` shows "Signing in to Google Drive is not set up on this server." in the sign-in window (it stays open), and the other endpoints answer `500 {"error":"not_configured"}`.
- If Google refuses our client (`invalid_client`, for example after the secret was deleted), `token` answers `500` and **keeps** the user's cookie, so nobody has to connect again once the secret is fixed.

---

## 8. When something goes wrong

| Symptom | Likely cause | Fix |
|---|---|---|
| The sign-in window says "not set up on this server" | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` missing, or the server was not restarted after a broker update | §5 |
| Google: "Error 400: redirect_uri_mismatch" | The callback is not registered exactly (scheme, host, port, path) | §4.4; wait a few minutes after saving |
| Google: "Access blocked: TrakTrak has not completed the Google verification process" / `access_denied` | App in Testing and this account is not a test user | Audience → **Test users** → add the account (§4.5) |
| Google: "Google hasn't verified this app" | Normal in Testing, and before brand verification | **Continue** (testers); verify the brand before launch |
| Connected, but saving or loading says "Google Drive error 403: Google Drive API has not been used in project …" | The Drive API is not enabled | §4.1, step 2; wait a minute |
| Every browser says "no longer connected" after about a week | App in Testing: refresh tokens last 7 days | Connect again; publish the app (§4.5) |
| An old browser says "no longer connected" after connecting many others | More than 100 refresh tokens for this account and client | Connect again in that browser |
| Every renewal fails with "not set up on this server" | The client secret was deleted or replaced, and the broker has the old one | Update `GOOGLE_CLIENT_SECRET` |
| The list is empty in a new browser | Signed in with another Google account, or the file was deleted (look in Drive's trash) | Use the same account; restore the file from the trash |

---

## 9. Checklist

- [x] Project created (§4.1)
- [ ] **Google Drive API enabled** (§4.1): shown by the first saved link
- [x] Google Auth Platform: app name, support email, **External**, contact (§4.2)
- [ ] Data Access: `drive.file` only (§4.3)
- [x] Client: Web application, the `localhost:8788` redirect URI; **secret copied** (§4.4)
- [ ] The `app.traktrak.link` redirect URI (§4.4): check before deploying
- [x] Test users added, at least the owner (§4.5)
- [x] `.dev.vars` filled in, server restarted; sign-in works
- [ ] Add a link, see `TrakTrak/links.json` in Drive
- [ ] Rerun `spike/` with this client and `drive.file` (`user-storage-spec.md` §12: not yet verified with our own client)
- [ ] Before launch: branding, privacy policy, Search Console domain, **Publish app**, brand verification, Cloudflare variables (§4.2, §4.5, §5)

Sources: [Using OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server), [Google Auth Platform: manage app audience](https://support.google.com/cloud/answer/15549945), [Manage OAuth clients](https://support.google.com/cloud/answer/15549257), [Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Usability and safety updates to Google Auth Platform (client secrets shown once)](https://developers.googleblog.com/pt-br/usability-and-safety-updates-to-google-auth-platform), [OAuth 2.0 overview: refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration).
