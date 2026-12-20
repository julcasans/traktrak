# TrakTrak — your reading list in your own storage

Status: proposal, 2026-12-13. Replaces `editions-spec.md`, `extension-cloud-spec.md` and `local-server-spec.md`, which stay in the repository as history. Written in English to match `spec.md`.

One product, kept as simple as the GitHub version:

- **A web page we host** (`https://app.traktrak.link`): the same plain HTML, CSS and vanilla JS as `docs/`, with no build step.
- **The list lives in the user's own cloud storage**: Google Drive, OneDrive or Dropbox, chosen by the user. It is the same `links.json` file as today (`spec.md` §4), in a folder the user can see, download, back up or delete without us.
- **We never store, receive or see the list.** The browser reads and writes the file in the user's storage directly.

The promise: **your reading list, in your own Drive, OneDrive or Dropbox. Save from any browser.**

What changes compared with the GitHub version: the GitHub repository and its personal access token are replaced by a storage provider the user connects with one sign-in.

---

## 1. Principles

| # | Principle | What it rules out |
|---|---|---|
| P1 | **The user owns the data.** One plain JSON file in their storage, readable without our app. | A database of ours; a format only our app can read; data stored in IndexedDB as the only copy. |
| P2 | **No data server.** Data travels between the browser and the user's provider only. | Any endpoint of ours that receives links, titles, notes or the file. |
| P3 | **Simple stack.** Plain HTML, CSS and vanilla JS, no framework, no build step (`spec.md` D5). | Libraries that need a bundler. |
| P4 | **Connect once per browser.** No sign-out every hour, no "session expired" screens. | A pure browser-only OAuth setup for Google Drive and OneDrive (§4.2). |
| P5 | **Leaving is one file.** Export, or simply take `links.json` from the storage folder. | Lock-in through the format or the location. |

The one server piece is the **token broker** (§4.3): a stateless function that only completes and renews OAuth sign-ins. It holds our app's OAuth secrets and stores nothing about users.

## 2. Non-goals (for now)

- Offline editing. As today, the page reads from and writes to the user's storage directly and needs a connection (decided; a local copy with a sync queue can come later, §11).
- Amazon S3 and S3-compatible storage, WebDAV (Nextcloud), a local file through the File System Access API, GitHub as a storage option. The adapter interface (§3.2) allows each later (§11).
- Accounts of our own, passwords, a user database.
- Phone apps. The page works in a phone browser.

---

## 3. Architecture

```
Browser ── https://app.traktrak.link  (static page: docs/)
   │
   ├── reads and writes links.json ─────────► Google Drive API / Microsoft Graph / Dropbox API
   │                                           (the user's own storage, directly from the browser)
   │
   └── sign-in and token renewal only ──────► https://app.traktrak.link/auth/*  (token broker, stateless)
                                                 └─► Google / Microsoft OAuth token endpoints
```

### 3.1 Hosting

- **Cloudflare Pages** serves `docs/`; **Pages Functions** on the same origin serve `/auth/*` (the broker). Same origin matters: the broker's cookie (§4.3) is then first-party, so browsers that block third-party cookies (Safari, Firefox, Chrome with protections on) still send it.
- Free tier covers expected traffic: the page is static and the broker is called a few times per user per day.
- **Domain:** `traktrak.link`, bought through Netlify on 2026-12-13 (registrar: Name.com). The app lives on `app.traktrak.link`, which can point to Cloudflare Pages with a CNAME in Netlify DNS; the apex (`traktrak.link`) needs Cloudflare as nameserver to be served by Pages, so move the nameservers to Cloudflare if the apex carries the landing page. The apex is the verified domain for Google, Microsoft and Dropbox (§4.4).
- Alternative with the same shape: Netlify or Vercel (static site plus functions). GitHub Pages cannot run the broker on the same origin.

### 3.2 Store adapters

`docs/store.js` already hides GitHub behind three functions: `load()` returns `{ data, sha }`, `commit(apply)` re-reads, applies a change and writes conditionally, retrying on conflict, and `test()` checks the connection. **That interface is the storage abstraction.** Each provider gets one adapter with the same interface; the rest of the app does not change.

```js
createStore(connection)   // picks the adapter from connection.provider
  → createDriveStore / createOneDriveStore / createDropboxStore
  → { load, commit, test }
```

Each adapter implements four operations against its API: find or create the folder, read the file and its version, write the file only if the version is unchanged, and report a conflict so `commit` retries (`MAX_ATTEMPTS`, backoff, as today). `sha` becomes an opaque `version` string.

| | Google Drive | OneDrive | Dropbox |
|---|---|---|---|
| API | Drive API (REST, CORS) | Microsoft Graph (REST, CORS) | Dropbox API v2 (REST, CORS) |
| Scope | `drive.file` (non-sensitive) | `Files.ReadWrite.AppFolder` (plus `User.Read` for the account name in Settings) | App folder access type |
| Where the file is | `My Drive/TrakTrak/links.json`, created by the app | `Apps/TrakTrak/links.json` | `Apps/TrakTrak/links.json` |
| What the app can see | Only files it created | Only its app folder | Only its app folder |
| Read | v2 `files.get?fields=etag` **first**, then the content (`alt=media`) | `GET …/special/approot:/links.json` (eTag), then content | `files/download` (content and `rev` in one response) |
| Version token | v2 file `etag` | `eTag` | `rev` |
| Conditional write | `PUT /upload/drive/v2/files/{id}?uploadType=media` with `If-Match: <etag>` → `412 conditionNotMet` | `PUT …/content` with `If-Match: <eTag>` → `412` | `files/upload` with `mode: {".tag":"update","update":<rev>}`, `strict_conflict: true` → `409` path conflict |
| Is the conditional write documented? | **No.** v3 ignores `If-Match` (a stale one answers `200`). v2 honours it, tested by third parties (below) and by our spike from a browser (§12), but Google documents `etag` only as an output field. v2 has no deprecation notice | **No** for `PUT …/content`: only `createUploadSession` documents `If-Match`. Microsoft staff on Q&A report `412` on simple uploads; our spike confirmed it from a browser (§12) | **Yes** |
| If it stops working | Writes succeed and conflicts go undetected, silently | Same | — |

All three show the file to the user in their own storage UI, so P1 holds: they can open, download or delete it there.

**Rules for the Drive adapter**, from a third party's tests against the live API (markyard ADR 0002, November 2026: 11 races of simultaneous uploads with the same etag, exactly one `200` each time, the rest `412`, content unchanged):

- Read the etag **before** the content. A write that lands between the two requests then gives a false conflict (one extra retry), never a lost update. The other order could pair old content with a new etag.
- Never send `If-Match: *`: Drive answers `200`, which makes the write unconditional. The adapter checks the etag's shape before sending it.
- The etag moves on content changes and on renames, not on views, moves or stars. A rename by the user in Drive causes one false conflict, which `commit` absorbs.
- Use the v2 `etag`, not v3's `version`: `version` also moves when the file is viewed or starred, and nothing in Drive accepts it as a precondition.
- Find the folder and the file by an app property (`traktrak: folder` / `traktrak: list`), not by name or place, so a move or rename by the user does not lose them. Create the file with its content in one multipart request, so nobody reads an empty file. If two browsers create it at once, both keep the oldest and the newer one goes to the trash; its write is retried on the kept file.

Sources: [markyard ADR 0002](https://github.com/giovacalle/markyard/blob/main/docs/adr/0002-save-is-a-drive-v2-if-match-compare-and-swap.md), [Stack Overflow: v3 has no conditional write](https://stackoverflow.com/questions/79865579/is-raceless-optimistic-concurrency-possible-in-google-drive-v3-interface), [RxDB issue 8413](https://github.com/pubkey/rxdb/issues/8413) (RxDB reads etags through v2 on purpose), [Graph `createUploadSession`](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0), [Microsoft Q&A on `If-Match` with `PUT …/content`](https://learn.microsoft.com/en-us/answers/questions/1515186/how-to-specify-conflict-behavior-for-a-put-request), [Dropbox `files/upload`](https://www.dropbox.com/developers/documentation/http/documentation#files-upload).

### 3.2.1 Plan B: write log and check after writing

Drive and OneDrive guarantee the conditional write only in practice, not in their documentation, and if either stops honouring it the failure is silent. So correctness must not depend on it. A second mechanism, the same for all three providers, detects any overwritten change and applies it again. It runs always, not only when the first one fails.

1. **Write log in the file.** The document gets an optional field `writes`: the IDs of its last 100 writes, newest last (about 2 KB). Each write adds a new random ID to the log of the version it was based on. A write therefore carries the log of every write whose content it includes.
2. **Outbox in the browser.** Before writing, the page saves the change as a description (`{ op: "archive", id: "k3j9…" }`, not a function) with its write ID in `localStorage`, on the app's origin.
3. **Check after writing.** About two seconds after a successful write, and on every later load in that browser, the page reads the file:
   - Write ID **in** the log: the change is in the file. Remove it from the outbox.
   - Write ID **not in** the log: another browser, which had read the file before this write landed, overwrote it. Apply the change again on the current file (a normal `commit`) and keep the original ID in the log, so the change is never applied twice.
4. **Applying a change twice is harmless anyway.** The operations in `docs/core.js` already behave that way: adding an existing URL is a duplicate, archiving an archived link changes nothing, renaming to the current name changes nothing. A change that no longer applies (its link was deleted elsewhere) is reported to the user, as `requireLink` does today.

Why the check is sound: a write that is based on a version containing a change also carries that change's ID, because the log is copied forward. Only a write based on an older version can drop a change, and it then drops its ID too. So "ID missing from the current log" means exactly "change lost".

Limits:

- A change is repaired the next time the browser that made it opens the page. The bookmarklet popup shares the outbox with the main page (same origin), so a popup closed before its check is repaired by the next page load in that browser. A browser that is never opened again keeps its lost change in its outbox.
- More than 100 writes between a change and its check would push its ID out of the log. Not a realistic case for one person.

With both mechanisms, the conditional write prevents most overwrites and the write log repairs the rest. If the conditional write stops working on Drive or OneDrive, the app stays correct and makes a few more repair writes.

Considered and rejected:

- **Check the version just before writing (v3 `version` or `md5Checksum`)**: the check and the write are two requests, so two writers can both pass. A smaller window is not a guarantee.
- **Repair from the provider's revision history**: Drive's revision list "might be incomplete", and Drive lets an app download an old revision of a non-Google file only after marking it "keep forever". Two providers, two different and fragile APIs.
- **A lock file**: Drive allows two files with the same name, so creating the lock is not atomic either. RxDB uses one with a timeout, which reduces the risk but does not remove it.
- **A lock service of ours**: exact, but the broker would hold per-user state.
- **One file per device, merged on read**: never overwrites, but the list stops being one readable file (P1) and every merge needs conflict rules.

### 3.3 Why no storage library

Researched, December 2026:

| Library | Covers | Why not |
|---|---|---|
| remoteStorage.js | remoteStorage servers, Dropbox, Google Drive | No OneDrive. Brings its own local cache and sync model and its own connect widget; its Drive backend has no per-app permission model, which points to the restricted `drive` scope and Google's paid security assessment (CASA). |
| RxDB (`replication-google-drive`, `replication-microsoft-onedrive`) | Drive, OneDrive (beta) | No Dropbox. Stores one file per document plus lock and signaling files, not one readable `links.json` (breaks P1). Needs a bundler (breaks P3). |
| unstorage | S3, HTTP, many server stores | No Drive, OneDrive or Dropbox driver. |
| Apache OpenDAL | Every provider | Rust, with Node bindings; no browser build. |

The adapters are small (about 80–120 lines each, the size of today's `store.js`), because the app only ever reads and writes one file. A shared OAuth helper (about 100 lines: PKCE, popup, state check) serves all three. If the hand-written OAuth code grows, `oauth4webapi` (zero dependencies, plain ES modules) can be vendored without a build step.

### 3.4 Data format

`spec.md` §4, `"version": 1`, plus one optional field, `writes`: the IDs of the last 100 writes (§3.2.1). Older files without it stay valid, and `validateData` already keeps fields it does not know. Every version of the app must read every older file (migrations by the `version` field).

- **History:** each provider keeps previous versions of the file (Drive revisions, OneDrive version history, Dropbox version history, with retention set by the provider and plan). Settings links to it. The in-page Undo (`spec.md` §5.1) stays as it is.
- **Commit messages** (`add: Example article`) disappear with git. Nothing in the UI depends on them.

---

## 4. Connecting the storage

### 4.1 What the user sees

1. Opens `https://app.traktrak.link`. With no connection in this browser, the page shows three buttons: **Google Drive**, **OneDrive**, **Dropbox**, and one line: "Your list is a file in your storage. We never see it."
2. Picks one. A provider popup asks to sign in (if needed) and to allow access to the app's folder only.
3. The page finds `links.json` in that folder, or creates it with `emptyData()`, and shows the list.
4. In another browser or on another device, the user picks the same provider and account and sees the same list.

Settings shows: the provider and account, a link to the file in the provider's UI, a link to its version history, **Disconnect** (forgets the connection in this browser; revokes the grant if the provider allows it), **Export** and **Import**.

### 4.2 Token lifetimes without a broker (rejected)

| Provider | Browser only | Effect on the user |
|---|---|---|
| Dropbox | PKCE with `token_access_type=offline` gives a long-lived refresh token | None |
| OneDrive | Single-page apps get a 24-hour refresh token that does not extend with use | A reconnect popup once a day |
| Google Drive | The browser token model gives a 1-hour access token and no refresh token; a new one needs a user click | A popup on the next click after each hour; after reopening the page, a "Connect" click before the list loads |

The popups usually close by themselves while the user is signed in to the provider, but they happen in the middle of saving a link, which is exactly the friction to avoid (P4).

### 4.3 Token broker

A stateless function at `/auth/*` on the same origin. It exists only because Google and Microsoft give long-lived refresh tokens to apps that can keep a client secret.

| Method | Path | Does |
|---|---|---|
| GET | `/auth/:provider/start` | Redirects to the provider's consent page (authorization code flow with PKCE and `state`) |
| GET | `/auth/:provider/callback` | Exchanges the code for tokens with the client secret; stores the refresh token in a cookie (below); returns the access token to the opener window |
| POST | `/auth/:provider/token` | Reads the cookie, gets a fresh access token from the provider, returns it (and rotates the cookie if the provider rotated the refresh token) |
| POST | `/auth/:provider/revoke` | Revokes at the provider and clears the cookie |

- **Refresh token in a cookie, not in JavaScript:** encrypted with a key held by the function (AES-GCM), `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/auth`, one per provider. The function keeps nothing between requests. Script on the page, including an injected one, only ever sees access tokens, which expire within an hour.
- **Access tokens** live in memory and `sessionStorage` of the page; the page asks `/auth/:provider/token` when one is about to expire. No user action.
- **What the broker sees:** OAuth codes and tokens in transit, never the list. Tokens are limited to the app's own folder (§3.2). Failures are logged with the provider, the step, the status and the first line of the provider's message, with email addresses removed.
- **Dropbox** works without the broker (PKCE public client with an offline refresh token). It goes through the broker anyway, so all three keep the refresh token in the same `HttpOnly` cookie instead of in `localStorage`.
- **CSRF:** `POST` endpoints check `Origin` equals the app origin; the callback checks `state` and the PKCE verifier.
- **Lifetime:** Google refresh tokens last until revoked or unused for 6 months; Microsoft's for confidential web apps last 90 days and extend with use; Dropbox's until revoked. A user who comes back after a long break reconnects with one click.

### 4.4 Provider registration (one-time, by us)

| Provider | What is needed | Cost |
|---|---|---|
| Google | OAuth client (web application) in Google Cloud; brand verification: verified domain, home page, privacy policy. `drive.file` is non-sensitive: no security assessment. Step by step in `google-drive-spec.md` | Free |
| Microsoft | App registration in Entra ID for personal and work accounts; publisher verification (verified domain, free Microsoft Partner Network ID) so work-account users see a verified publisher. Step by step in `onedrive-spec.md`, which also records an open question: whether `Files.ReadWrite.AppFolder` works for work accounts | Free |
| Dropbox | App with app-folder access; apply for production status (development apps are limited to 500 users). Step by step in `dropbox-spec.md` | Free |

---

## 5. Directory page and add form

Unchanged from `spec.md` §5–§6, except:

- The "no token" states in `app.js` and `add.js` become "not connected", with the three provider buttons.
- Settings (`mountSettings`, `settings.js`) becomes the connection panel of §4.1.
- Errors name the provider ("Dropbox could not be reached"), not GitHub.
- Content Security Policy `connect-src`: `'self' https://www.googleapis.com https://graph.microsoft.com https://*.1drv.com https://*.microsoftpersonalcontent.com https://*.sharepoint.com https://api.dropboxapi.com https://content.dropboxapi.com`. Graph answers a read of `…/content` with a redirect to a OneDrive (`1drv.com`, `microsoftpersonalcontent.com`) or SharePoint download host, which the policy must allow too.

## 6. Bookmarklet

Unchanged (`spec.md` §7): it opens `https://app.traktrak.link/add.html#url=…&title=…` in a popup. The page goes after `#`, which browsers do not send to the server (P2); since 2026-12-20, before that it went after `?`, and `add.js` still accepts those bookmarklets. `add.js` clears the address at once and keeps the page in `sessionStorage`, so a sign-in without a popup does not send it either. The popup is on the app's origin, so it gets an access token from the broker cookie like the main page. It works the same in Chrome, Safari and Firefox, and it is the way to save a single link where there is no extension.

## 7. Chrome extension

Since 2.1.0 (S11) the extension saves single pages as well as tabs, so a Chrome user needs nothing else. It has **no storage code and no credentials**; the hosted page writes.

**One page** (`extension/page.js`, `menus.js`): **Save this page** in the popup, the shortcut Alt+Shift+S, and the right-click menu (the page, a link, or the page with the selected text as its note). Each keeps the page as a batch of one, scope `page`, and opens `add.html?ext=<extension id>&batch=<batch id>` in a small window; the add form asks for it as in step 3 below. The address and title are never in the window's address. If the page is already saved, the selected text goes after its note and nothing changes until the user saves.

**Several tabs:**

1. The popup offers **Save selected tabs** (when more than one is selected), **Save this group** and **Save all tabs**.
2. The extension collects the tabs (`extension/tabs.js`), keeps them as a batch in `chrome.storage.session` (the service worker may stop meanwhile; batches expire after an hour) and opens `https://app.traktrak.link/import.html?ext=<extension id>&batch=<batch id>` in a new tab.
3. The page asks the extension for the batch through `chrome.runtime.sendMessage(<extension id>, …)`; the manifest's `externally_connectable` allows only the app origin, and the service worker checks the sender's origin again. The page shows the tabs and a tag field with the list's tags as suggestions (here rather than in the popup, which cannot read the list).
4. The page saves the batch in one write (`importItems`, duplicates skipped) as a serializable change (`{ op: "import", items, tags }`, §3.2.1).
5. Only after that write does the page ask "Close saved tabs?"; on yes it first waits for the check after writing (§3.2.1, which saves the batch again if another browser overwrote it), then asks the extension to close them, and the extension closes only tabs of that batch that still show the page that was saved (`spec.md` D12: a failure never loses tabs). The question is on the page because that is where the user is looking; the extension still closes nothing it was not told was saved.

The popup also opens the reading list, in the tab that already shows it if there is one. Removed: `extension/storage.js`. Permissions: `tabs`, `tabGroups`, `contextMenus`, `storage` (for `chrome.storage.session` only); no host permissions. An unpacked copy also talks to the local dev server (`http://localhost:8788`); `scripts/pack-extension.sh` takes that address out of the store copy's manifest. The listing text and the permission justifications are in `chrome-web-store.md`. Distributed through the Chrome Web Store ($5 once); Edge, Brave and other Chromium browsers can install it from there.

---

## 8. Free, donations and paid

- **Free:** everything in this spec.
- **Donations:** Ko-fi, linked from the page footer, Settings and the public site, with no pop-ups (`launch-plan.md` L3). The address is `DONATE_URL` in `docs/ui.js`, repeated in the pages of `site/`.
- **Paid version with more features:** which features is open (§12). Constraint to keep: paid features must not move the list out of the user's storage (P1, P2). A feature that needs a server (for example public collections) is designed so the server publishes only what the user chooses to make public.

Running costs: domain (about €1 a month), Cloudflare free tier, free provider registrations, Chrome Web Store $5 once. No per-user cost, because we store nothing.

## 9. Privacy and security

- Privacy policy: we do not receive the list; the broker handles sign-in tokens only and stores nothing; sub-processor is the host (Cloudflare). Required for Google brand verification.
- The app requests the narrowest scope each provider offers (app folder or app-created files), so a stolen token cannot reach the rest of the user's storage.
- Accepted risk, as today: script running on the page can use the current access token while it is valid. The `HttpOnly` cookie keeps the long-lived refresh token out of its reach.

## 10. Moving in and out

- **From the GitHub version:** Settings → Import → choose `data/links.json` (same format).
- **Between providers:** Export JSON, connect the other provider, Import. Later a "Move to…" button can do both.
- **Leaving:** the file is already in the user's storage.

## 11. Later, not in v1

- S3-compatible storage (S3, R2, B2, MinIO): access keys in the browser and a CORS rule set by the user; S3 supports conditional writes with `If-Match` since 2024. For technical users.
- WebDAV (Nextcloud), and a local file through the File System Access API (Chromium only).
- Local copy in IndexedDB with a queue of changes, for offline use.
- Firefox extension for tab groups (Firefox has no `externally_connectable`; it would need another way to hand the batch to the page).

## 12. Open questions

1. ~~Conditional writes from a browser~~ **Settled by the spike, 2026-12-14** (§15 step 1; code in `spike/`). Run from a browser page on `http://127.0.0.1:8770` with tokens from Google's OAuth Playground (`drive.file`), Graph Explorer (`Files.ReadWrite`, personal Microsoft account) and a Dropbox app-folder app:

   | Check | Google Drive | OneDrive | Dropbox |
   |---|---|---|---|
   | CORS lets the browser send the conditional write and read the error | Yes | Yes | Yes |
   | Write with the current version | `200` | `200` | `200` |
   | Write with an old version | `412`, content unchanged | `412`, content unchanged | `409`, content unchanged |
   | 3 simultaneous writers with the same version, 10 rounds | Exactly one winner every round; the file holds its content | Same | Same |
   | Read right after a write returns the new content and version | 10/10 | 10/10 | 10/10 |
   | Plan B: an overwrite is detected and repaired (§3.2.1) | Yes | Yes | Yes |
   | Notes | v3 with a stale `If-Match`: `200` (ignored). v2 with `If-Match: *`: `200` (unconditional). Both as expected | Content read directly through `/content` (the redirect works from the browser) | — |

   Rerun on 2026-12-16 with our own OAuth clients and narrow scopes (`drive.file`, `Files.ReadWrite.AppFolder`, Dropbox app folder): all checks passed, as reported by the owner. Not covered: OneDrive work or school accounts. The Drive and OneDrive behaviour remains undocumented, so the write log stays (S10).
2. **Paid features:** which ones, and how a licence is checked without accounts of our own (for example a signed licence key from a merchant of record such as Polar or Lemon Squeezy).
3. ~~Licence of the code~~ **Settled 2026-12-15:** FSL-1.1-ALv2, in `LICENSE`. Source available, not open source (`launch-plan.md` L5).
4. ~~Name and domain~~ **Settled 2026-12-14:** **TrakTrak**, at `traktrak.link` (app on `app.traktrak.link`).

---

## 13. Decisions

| # | Decision | Rationale |
|---|---|---|
| S1 | A hosted static page; the list in the user's Google Drive, OneDrive or Dropbox. | Keeps the GitHub version's simplicity and gives non-technical users a storage they already have. |
| S2 | One `links.json` per user, same format as today, in a folder the user can see. | Data ownership and zero migration. |
| S3 | Own small adapters behind the existing `load`/`commit`/`test` interface; no storage library. | No library covers the three providers while keeping one plain file and no build step. |
| S4 | Narrowest scopes: `drive.file`, `Files.ReadWrite.AppFolder`, Dropbox app folder. | Least access; `drive.file` avoids Google's restricted-scope assessment. |
| S5 | Stateless token broker on the same origin; refresh tokens in an encrypted `HttpOnly` cookie. | Connect once per browser for all three providers; long-lived tokens out of page scripts; nothing stored. |
| S6 | Online only, as today. | Simplest; offline can come later behind the same interface. |
| S7 | Extension only for tab groups, delegating the write to the page. (Single pages added by S11.) | Single links use the bookmarklet in every browser; the extension needs no credentials. |
| S8 | Free with donations; a paid version with more features, to be defined. | No per-user costs; paid features must not take the data. |
| S9 | Cloudflare Pages plus Functions. | Static hosting and the broker on one origin, free tier. |
| S10 | Conditional writes where the provider honours them (Drive through v2), plus a write log and a check after every write for all providers. | Drive and OneDrive honour conditional writes in practice but do not document them, and a silent failure would lose links. The write log keeps the app correct without that guarantee. |
| S11 | From 2.1.0 the extension also saves single pages, links and selected text, through the hosted add form (2026-12-20). | With tab groups alone it offered little, and sent its users to install a bookmarklet. Still no credentials and no host permissions. All saving stays free; a paid version would be about what comes after saving. |

## 14. Reuse of the current code

| Files | Change |
|---|---|
| `docs/view.js`, `undo.js`, `motion.js`, CSS, fonts, `bookmarklet.*`, `tests/` | Unchanged |
| `docs/core.js`, new `docs/changes.js` | Each change also gets a serializable description (`{ op, ...args }`) and one function, `applyChange`, that applies a description, so the outbox can apply a change again after a reload (§3.2.1). `applyChange` lives in `changes.js` because it also uses `undo.js`, and `core.js` is copied into the extension |
| `docs/store.js` | GitHub code becomes three adapters plus a `createStore(connection)` dispatcher; same `load`/`commit`/`test`; `DEFAULTS` removed. `commit` adds the write ID to `writes`; `save(change)` keeps the outbox and `check()` is the check after writing (§3.2.1) |
| `docs/settings.js`, `mountSettings` in `ui.js`, token checks in `app.js` and `add.js` | Connection state and panel (§4.1) |
| New `docs/auth.js` | OAuth helper: popup, PKCE, `state`, access tokens from the broker |
| New `docs/import.html`, `import.js`, `extension.js` | Receives batches from the extension (§7) |
| New `functions/auth/[[path]].js` | The token broker (§4.3) |
| `extension/` | Popup with the two bulk actions; messaging to the page; `storage.js`, single-tab form and context menu removed; manifest permissions reduced. Only `core.js` and `base.css` are still copied into `extension/shared/` |
| `docs/help.html`, `README.md` | Rewritten for providers instead of GitHub tokens |
| `editions-spec.md`, `extension-cloud-spec.md`, `local-server-spec.md` | Marked as superseded by this spec |

## 15. Order of work

1. ~~**Spike**~~ (done 2026-12-14, results in §12): read, conditional write and conflict on each provider from a test page on the app's origin, with real tokens; settle open question 1. Also overwrite a change on purpose (a write with conditional checks turned off) and check that the write log repairs it.
2. **Broker and Dropbox adapter** (code done 2026-12-14; not yet run against a real Dropbox app): the full path on the provider with the simplest API; the existing UI running on it. `functions/auth/[[path]].js`, `docs/auth.js`, the Dropbox adapter in `docs/store.js`, the connection panel, and `scripts/dev.mjs` to run page and broker locally. Commits already add their ID to `writes`; the outbox and the check after writing are left for step 3, since Dropbox documents its conditional write.
3. **OneDrive and Google Drive adapters** (code done 2026-12-14; not yet run against real Google and Microsoft apps, which need the registrations of §4.4), the outbox and check after writing (§3.2.1, with the serializable changes of §14), Export and Import in the connection panel, import from the GitHub file (the same Import). Tested with fakes of the three APIs, and in the browser with an in-page fake of Drive, including an overwrite repaired by the check.
4. **Extension rework** (§7) and Chrome Web Store listing (code done 2026-12-14; tested with fakes of Chrome's APIs, and in the browser with an in-page fake of the extension and Dropbox, including an overwrite repaired before the tabs close; not yet loaded in a real Chrome against a real provider). New `docs/import.html`, `docs/import.js` and `docs/extension.js`; the extension is the two buttons, `batches.js`, `messages.js` and icons. The listing is prepared in `chrome-web-store.md` and the package by `scripts/pack-extension.sh`; publishing needs the developer account, the privacy policy of step 5 and screenshots.
5. **Launch** (the working plan, with what is done, is `launch-plan.md`): domain, privacy policy, Google brand verification, Dropbox production status, Microsoft publisher verification, donations link.
6. **Paid features**, once chosen.
