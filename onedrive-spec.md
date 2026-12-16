# OneDrive: the app registration, its keys and the token broker

Status: guide, 2026-12-14. Explains the OneDrive part of step 3 of `user-storage-spec.md` §15: what the Microsoft app registration is, how to create it, where `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` come from, and how the page, the broker and OneDrive (through Microsoft Graph) talk to each other. It follows the shape of `dropbox-spec.md`; words such as *redirect URI*, *PKCE*, *state*, *refresh token* and *token broker* are explained there (§2), and `COOKIE_KEY` too (§5.3).

---

## 1. The short version

- **There is one Microsoft app registration, and it is ours: TrakTrak.** We create it once in Microsoft Entra. Users never create anything and never copy a key.
- **`MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` identify that registration**, not any user. One pair for the whole product.
- **A user only clicks "OneDrive", signs in with their Microsoft account and accepts.** TrakTrak asks for `Files.ReadWrite.AppFolder`: OneDrive creates `Apps/TrakTrak/` in that user's OneDrive, and TrakTrak can read and write only inside it.
- **What is per user is a refresh token**, kept encrypted in an `HttpOnly` cookie in that user's browser, as for Dropbox.

```
            once, by us                                   per user, per browser
 ┌─────────────────────────────────┐      ┌──────────────────────────────────────────────┐
 │ Microsoft Entra tenant          │      │ "OneDrive" → sign in → Accept                 │
 │   App registration "TrakTrak"   │      │   → refresh token in an HttpOnly cookie       │
 │     Application (client) ID     │      │   → Apps/TrakTrak/links.json in their own     │
 │     Client secret (server only, │      │     OneDrive                                  │
 │       expires: renew it!)       │      └──────────────────────────────────────────────┘
 └─────────────────────────────────┘
```

---

## 2. What is different from Dropbox

| | Dropbox | OneDrive |
|---|---|---|
| Where you register | App Console | Microsoft Entra admin center → **App registrations** (needs a Microsoft Entra tenant, §4.1) |
| Permission | App folder access type | Delegated permission `Files.ReadWrite.AppFolder` (plus `User.Read` for the name in Settings and `offline_access` for the refresh token) |
| The folder | `Apps/TrakTrak`, named in the App Console | `Apps/<registration's display name>`, created by OneDrive on first use. The display name must be **TrakTrak**. `Apps` may appear translated in the user's language |
| Accounts | Dropbox accounts | Personal Microsoft accounts (outlook.com, hotmail.com, live.com) and, in principle, work or school accounts (§4.6) |
| Access token | About 4 hours | About 1 hour |
| Refresh token | Until revoked | 90 days, renewed on every use, and **replaced** on each renewal (the broker stores the new one) |
| Revoking | An API call | **No API to withdraw one app's access.** Disconnect forgets it in the browser; the user removes the app in their Microsoft account (§6.4) |
| Secret | Never expires | **Expires**, at most after 24 months. When it does, nobody can renew a token until a new one is set (§4.4) |

---

## 3. Who holds what

| Item | Where it lives | Who can read it |
|---|---|---|
| Application (client) ID | Entra → App registrations → Overview; `MICROSOFT_CLIENT_ID` in the broker's environment | Anyone (it is in the sign-in URL) |
| Client secret | `MICROSOFT_CLIENT_SECRET` in the broker's environment (Cloudflare encrypted variable, or `.dev.vars` locally) | Only the broker |
| Refresh token | Cookie `tt_onedrive`, encrypted with `COOKIE_KEY`, `HttpOnly` | Only the broker can decrypt it |
| Access token | Page memory and `sessionStorage` (`traktrak.token.onedrive`) | The page, for about an hour |
| "This browser uses OneDrive" | `localStorage` key `traktrak.connection` | The page |
| The reading list | `Apps/TrakTrak/links.json` in the user's OneDrive | The user, and the page while it holds an access token. **Never the broker.** |

---

## 4. Create the app registration (once)

### 4.1 A Microsoft Entra tenant

An app registration lives in a Microsoft Entra tenant (a directory). If you have none:

- Sign in to <https://entra.microsoft.com> with your Microsoft account. If it says the account has no directory, create a free Azure account at <https://azure.microsoft.com/free>: it creates a tenant ("Default Directory") with your account as its administrator. Registering an app costs nothing.
- A Microsoft 365 business or developer subscription already has a tenant; you can use it.

Use an account and tenant you will keep: the registration cannot be moved.

### 4.2 Register the app

**Entra admin center → Identity → Applications → App registrations → New registration:**

| Field | Value |
|---|---|
| **Name** | `TrakTrak`. ⚠️ OneDrive names the user's folder after it (`Apps/TrakTrak`), the first time each user connects. Renaming the registration later does not rename folders that already exist. Choose it now |
| **Supported account types** | **Accounts in any organizational directory and personal Microsoft accounts** (multitenant and personal). The broker uses the `common` endpoint, which needs this choice |
| **Redirect URI** | Platform **Web**, `http://localhost:8788/auth/onedrive/callback` |

Click **Register**. The **Overview** page shows the **Application (client) ID**: this is `MICROSOFT_CLIENT_ID`.

Then **Authentication → Web → Redirect URIs → Add URI** → `https://app.traktrak.link/auth/onedrive/callback` → **Save**. Leave *Implicit grant* (access tokens, ID tokens) unticked: the broker uses the code flow.

Microsoft accepts plain `http` only for `localhost`. The platform must be **Web**, not *Single-page application*: a SPA redirect gets only a 24-hour refresh token, and Microsoft refuses a client secret for it.

### 4.3 API permissions

**API permissions → Add a permission → Microsoft Graph → Delegated permissions**, tick:

| Permission | Why |
|---|---|
| `Files.ReadWrite.AppFolder` | Read and write only inside `Apps/TrakTrak` |
| `User.Read` | Settings shows who is connected (`GET /me`). Usually already listed |
| `offline_access` | A refresh token, so the user connects once |

Click **Add permissions**. Do **not** click *Grant admin consent*: each user consents for themselves. The broker also sends these three scopes in the sign-in URL (`functions/auth/[[path]].js`), so the user's consent screen lists them whether or not they are here; listing them here keeps the registration honest and is what publisher verification and tenant admins see.

### 4.4 The client secret

**Certificates & secrets → Client secrets → New client secret:**

- Description: `broker`. Expires: the longest offered, **24 months**.
- Click **Add**, then copy the **Value** column at once (not the *Secret ID*): this is `MICROSOFT_CLIENT_SECRET`. ⚠️ Entra shows it only now.

**Before it expires**, add a new secret, put it in the broker, redeploy, and only then delete the old one. Put a reminder in your calendar a month before the date. If it does expire, every token renewal fails: the broker answers `500` and keeps users' cookies (§7), the page says "Signing in to OneDrive is not set up on this server", and everyone is back as soon as the new secret is in place.

### 4.5 Branding

**Branding & properties:** logo (`site/logo/traktrak-215.png`; use another size from there if the form asks for it), home page `https://traktrak.link`, terms `https://traktrak.link/terms`, privacy statement `https://traktrak.link/privacy`, and **Publisher domain** `traktrak.link` (verified by placing a JSON file Microsoft gives you at `https://traktrak.link/.well-known/microsoft-identity-association.json`). Optional now, needed for §4.6. In this repository the file goes in `site/.well-known/`, with the Application (client) ID of §4.2, which is not a secret:

```json
{ "associatedApplications": [{ "applicationId": "<Application (client) ID>" }] }
```

### 4.6 Work and school accounts, and publisher verification

- **Personal Microsoft accounts** can use the app as soon as it is registered.
- **Work or school accounts** are a separate world: their organisation decides. Many organisations let users consent only to apps from a **verified publisher**, so without verification those users see "Need admin approval". Publisher verification is free: a verified publisher domain (§4.5) and a Microsoft AI Cloud Partner Program ID, then **Branding & properties → Publisher verification**. Part of step 5 (Launch) of `user-storage-spec.md` §15.
- ⚠️ **Open question:** Microsoft's documentation disagrees on whether `Files.ReadWrite.AppFolder` works for work or school accounts. The OneDrive permissions reference says it is valid only for personal accounts; the newer Graph guide on app folders says it works for both. Our spike used a personal account only (`user-storage-spec.md` §12). Test with a work account before promising it; if it fails, the options are to support personal accounts only (and say so on the connect screen), or to ask work accounts for `Files.ReadWrite`, which reaches all of their files.

**Cost:** none. Registering apps, Graph calls and publisher verification are free; each list takes space in the user's own OneDrive.

---

## 5. Put the keys where the broker reads them

Local: add to `.dev.vars` (see `.dev.vars.example`; `COOKIE_KEY` is shared by all providers):

```
MICROSOFT_CLIENT_ID=<Application (client) ID from §4.2>
MICROSOFT_CLIENT_SECRET=<secret Value from §4.4>
```

Then **restart** `node scripts/dev.mjs` and open <http://localhost:8788>, with `localhost`, not `127.0.0.1`.

Production: Cloudflare Pages → the project → **Settings → Variables and Secrets** → `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` as encrypted values, then redeploy.

---

## 6. The flows

### 6.1 Connecting (once per browser)

The same sequence as Dropbox (`dropbox-spec.md` §6.1), with these addresses and parameters:

| Step | Microsoft |
|---|---|
| Consent page | `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` with `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256`, `scope=offline_access Files.ReadWrite.AppFolder User.Read` |
| What the user sees | Pick or sign in to an account; the first time, "Let this app access your info?" listing the permissions (**Accept**) |
| Code exchange | `POST https://login.microsoftonline.com/common/oauth2/v2.0/token` with the code, the PKCE verifier, the scopes, client ID and secret |
| Cookie | `tt_onedrive` |

### 6.2 Every visit: getting an access token

`POST /auth/onedrive/token` → the broker sends `grant_type=refresh_token` **with the same scopes** to the token endpoint → `{access_token, expires_in ≈ 3600}` and a **new refresh token**, which the broker seals into a fresh `tt_onedrive` cookie. As for Dropbox, a `401` from Graph makes the page renew once and repeat; a `401` from the broker shows Connect again.

### 6.3 Reading and saving the list

The page talks to Microsoft Graph directly (`docs/store.js`, `createOneDriveAdapter`). `If-Match` on a simple upload is not in Microsoft's documentation, but Graph honours it: tested from a browser by our spike (`user-storage-spec.md` §3.2, §12).

| Step | Request | Notes |
|---|---|---|
| Read the version | `GET /v1.0/me/drive/special/approot:/links.json?$select=id,eTag` | **First**. `404`: no file yet, the list starts empty. The first call to `approot` creates `Apps/TrakTrak` |
| Read the content | `GET /v1.0/me/drive/items/{id}/content` | Graph answers with a redirect to a download host (`my.microsoftpersonalcontent.com`, seen 2026-12-15, or `*.1drv.com` for personal accounts, `*.sharepoint.com` for work accounts). The page's Content Security Policy allows all of them |
| Write | `PUT /v1.0/me/drive/items/{id}/content` with `If-Match: <eTag>` | `412` → conflict: `commit` reads again and retries. `404` (deleted meanwhile) is also treated as a conflict |
| First save | `PUT /v1.0/me/drive/special/approot:/links.json:/content?@microsoft.graph.conflictBehavior=fail` | `409` if another browser created it first: conflict, retry |
| Who am I | `GET /v1.0/me?$select=displayName,mail,userPrincipalName` | For Settings |
| Folder link | `GET /v1.0/me/drive/special/approot?$select=webUrl` | Settings |

Each save also appends its ID to the file's `writes` list, and the page checks two seconds later that it is still there (`user-storage-spec.md` §3.2.1). If Microsoft ever stopped honouring `If-Match`, that check would repair the lost change.

### 6.4 Disconnecting

`POST /auth/onedrive/revoke` → the broker clears `tt_onedrive` and answers `{"revoked": false}`: Microsoft has no endpoint that withdraws one app's access for one user. The page forgets the connection. Settings tells the user where to remove the app:

- Personal accounts: <https://account.live.com/consent/Manage> → TrakTrak → **Remove these permissions**.
- Work or school accounts: <https://myapps.microsoft.com> (or their administrator).

After that, every browser shows Connect again. The list stays in OneDrive.

---

## 7. Broker API

Exactly as in `dropbox-spec.md` §7, with `onedrive` in the path (`/auth/onedrive/start`, `/callback`, `/token`, `/revoke`) and these differences:

- `start` redirects to `login.microsoftonline.com/common` with the parameters of §6.1.
- `token` sends the scopes again and stores the rotated refresh token.
- `revoke` calls nothing at Microsoft; it clears the cookie and answers `{"revoked": false}`.
- Missing `MICROSOFT_CLIENT_ID` or `MICROSOFT_CLIENT_SECRET`: `start` shows "Signing in to OneDrive is not set up on this server." in the sign-in window (it stays open), and the other endpoints answer `500 {"error":"not_configured"}`.
- If Microsoft refuses our client (`invalid_client`: wrong or expired secret), `token` answers `500` and **keeps** the user's cookie.

---

## 8. When something goes wrong

Microsoft's sign-in errors carry an `AADSTS` code; search it on <https://login.microsoftonline.com/error> for details. The sign-in window only says "OneDrive did not complete the sign-in": the code is in the server's log, on a line that starts with `[auth] onedrive` (the `node scripts/dev.mjs` terminal locally; `wrangler pages deployment tail` in production).

| Symptom | Likely cause | Fix |
|---|---|---|
| The sign-in window says "not set up on this server" | `MICROSOFT_CLIENT_ID` or `MICROSOFT_CLIENT_SECRET` missing, the secret expired, or the server was not restarted after a broker update | §4.4, §5 |
| `AADSTS50011`: the redirect URI does not match | The callback is not registered exactly, or registered under *Single-page application* instead of *Web* | §4.2 |
| `AADSTS700016` (app not found) or "You can't sign in here with a personal account" | *Supported account types* is not "any organizational directory and personal Microsoft accounts" | Change it under **Authentication** (or the manifest's `signInAudience`) |
| `AADSTS7000215` / `AADSTS7000222`: invalid or expired client secret | Wrong value (the *Secret ID* instead of the *Value*), or it expired | New secret, §4.4 |
| "Need admin approval" | Work or school account whose organisation blocks unverified apps | Publisher verification (§4.6), or that organisation's administrator |
| Connected, but loading fails with "OneDrive error 403" | Work or school account where `Files.ReadWrite.AppFolder` is not honoured | The open question of §4.6 |
| The folder is called something other than `TrakTrak` | The registration's display name, at the time the user first connected; or `Apps` translated | Expected; the folder link in Settings always points to the right one |
| "No longer connected" after a long break | Refresh token unused for 90 days | Connect again |

---

## 9. Checklist

- [x] A Microsoft Entra tenant (§4.1)
- [x] Registration `TrakTrak`, **personal and organisational accounts**, Web redirect URI for `localhost:8788` (§4.2)
- [ ] Web redirect URI for `app.traktrak.link` (§4.2): check before deploying
- [ ] Delegated permissions `Files.ReadWrite.AppFolder`, `User.Read`, `offline_access` (§4.3)
- [x] Client secret **Value** copied (§4.4)
- [ ] Its expiry date in the calendar (§4.4)
- [x] `.dev.vars` filled in, server restarted; sign-in works
- [ ] With a personal account, add a link, see `Apps/TrakTrak/links.json` in OneDrive
- [x] Rerun `spike/` with this registration and `Files.ReadWrite.AppFolder` (passed 2026-12-16, `user-storage-spec.md` §12)
- [ ] Try a work or school account and settle §4.6
- [ ] Before launch: branding, publisher domain, publisher verification, Cloudflare variables (§4.5–4.6, §5)

Sources: [Register an application in Microsoft Entra ID](https://learn.microsoft.com/entra/identity-platform/quickstart-register-app), [Microsoft identity platform: authorization code flow](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow), [Refresh tokens in the Microsoft identity platform](https://learn.microsoft.com/entra/identity-platform/refresh-tokens), [Using app folder in OneDrive and SharePoint](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder), [OneDrive permissions reference](https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/permissions_reference), [Publisher verification](https://learn.microsoft.com/entra/identity-platform/publisher-verification-overview).
