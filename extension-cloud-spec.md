# Pages to Read Later — Extension (Local) and Cloud Editions

> Superseded by [user-storage-spec.md](user-storage-spec.md). Kept as history.

Status: proposal, 2026-12-13. Replaces the local edition of `editions-spec.md` (§4: the installable Go app) and `local-server-spec.md`. The cloud edition keeps the design of `editions-spec.md` §5, summarized here. Written in English to match `spec.md`.

Two editions of the same product:

| | **Local** (free) | **Cloud** (paid) |
|---|---|---|
| What the user installs | The Chrome extension, from the Chrome Web Store | Nothing required; the extension is recommended on Chromium browsers |
| Where the list lives | Inside the extension, in that browser on that computer | On our server, one folder per user |
| Where the list is read | A page of the extension | `https://app.<domain>`, in any browser, on any device |
| How links are saved | The extension: toolbar, context menu, save all tabs or a tab group | The extension in Chromium browsers and Firefox; the bookmarklet in Safari; the share sheet on phones |
| Browsers | Chrome, Edge, Brave, Opera, Vivaldi (Chromium), later Firefox; each with its own list | Every browser and device, one list |
| Server | None | A Go server we run |
| Price | Free | About €30 a year, 30-day trial |

The promise of the paid edition: **your reading list on any device, in any browser. Save from anywhere.**

Both editions share the web UI (`docs/`), the data format (`spec.md` §4) and the Chrome extension. Only the storage differs, behind one store interface (§3.2).

---

## 1. Why an extension for the local edition

`editions-spec.md` made the local edition an installable Go app. An extension is better for this product:

| | Installable Go app | Extension |
|---|---|---|
| Install | Download an installer; operating-system warnings | One click in the Chrome Web Store, no admin rights |
| Fixed cost of the free edition | Apple Developer ID (about €99 a year) and Windows code signing (about €120–400 a year) | $5 once (Chrome Web Store developer account) |
| Maintenance | Installers for three systems, tray icon, start at login, updates, one build per platform | One extension; the store updates it |
| Discovery | Our website only | Search and reviews in the Chrome Web Store |
| Free to paid | Export, sign up, import | One "Sync everywhere" button in the extension |
| Code already written | Server and packaging still to do | Popup, context menu and bulk save exist today |

What the extension cannot do, and what that means:

- **One list per browser.** An extension cannot write a shared file for Safari and Firefox, and Chromium browsers each keep their own copy. One list everywhere is what the cloud edition sells.
- **No phone.** Chrome on phones has no extensions. Phones are a cloud feature.
- **No bookmarklet in the local edition.** A bookmarklet runs inside the page being visited, and a web page cannot read or write an extension's data. The extension does the same job better.
- **Uninstalling deletes the data.** Mitigated by automatic backups (§4.4).

## 2. Why the cloud edition needs our own server

The cloud has to keep accounts, store each user's list, serve the web app and the API, and react to payments. A hosted backend (Supabase, Firebase) would also be a server, but one that ties the product to a vendor's pricing. One small Go process on one machine does it for about €5–15 a month (§5.5).

---

## 3. Shared core

### 3.1 Repository layout

```
docs/            Web UI: plain HTML, CSS and vanilla JS modules, no build step. The source of truth.
extension/       Manifest V3 extension
  app/           A copy of docs/, made by scripts/sync-shared.sh (Chrome cannot load files outside the extension folder)
server/          Go cloud server (go.mod at the repository root, so go:embed can include docs/)
tests/           JavaScript tests, plus shared test fixtures read by the Go tests
```

`scripts/sync-shared.sh` grows from copying four files into `extension/shared/` to copying the whole UI into `extension/app/`. The tests keep failing when the copies drift.

### 3.2 Store adapters

The UI reaches its data through the interface `docs/store.js` already has: `load()` returns the document and a version tag; `commit(apply)` re-reads, applies a change and writes it back only if nothing changed in between.

| Adapter | Used by | How a write is protected |
|---|---|---|
| `ExtensionStore` (new) | Local edition | `chrome.storage.local`, with every read-apply-write inside a Web Lock (`navigator.locks.request('doc', …)`). Every extension context (popup, list page, import page, service worker) shares the extension's origin, so they share the lock. |
| `ApiStore` (new) | Cloud edition, in the extension and in the web app | `GET`/`PUT /api/doc` with `ETag` and `If-Match`; the server answers `412` and the adapter retries, as it does today with GitHub's `409`/`422` |
| `GitHubStore` (exists) | The personal GitHub setup, and the one-time import from it | GitHub's blob `sha` |

Other open copies of the list page follow changes through `chrome.storage.onChanged` (local) or a reload when the tab regains focus (cloud).

### 3.3 Data format

Unchanged: one `links.json` document (`spec.md` §4), `"version": 1`. Each adapter also keeps the last 50 versions as history, with a message per change (`add: Example article`), for undo and restore. History replaces git history.

Migrations run in code when a document with an older `version` is opened, in the extension and on the server alike.

---

## 4. Local edition: the extension (free)

### 4.1 What the user sees

1. Installs the extension from the Chrome Web Store (or Edge Add-ons).
2. A welcome page opens: what the extension does, where the list is kept ("in this browser, on this computer"), and a switch to turn on automatic backups (§4.4).
3. From then on:
   - **Toolbar popup:** save the current tab with category, tags and note (`spec.md` §6), save this tab group, save all tabs, and **Open reading list**.
   - **Context menu:** "Save to reading list" on a page or a link.
   - **Keyboard shortcut** to open the popup (`commands` in the manifest; the user can change it in `chrome://extensions/shortcuts`).
   - **Reading list:** the full directory from `docs/index.html`, opened as an extension page (`chrome-extension://<id>/app/index.html`) in a tab.

Everything the directory does today (categories, tags, search, archive, undo, rename and merge) works the same, because it is the same code with `ExtensionStore` underneath.

### 4.2 Storage

- `chrome.storage.local` with the `unlimitedStorage` permission (without it the limit is 10 MB). Keys: `doc` (the document), `rev` (a revision number), `history` (the last 50 versions), `settings`.
- A document of 10 000 links is about 3 MB, so reading and writing it whole on each change is fine.
- `chrome.storage.sync` is not used for the list: its limit is about 100 KB. It can hold small settings.

### 4.3 Export and import

- **Export:** JSON (lossless) and Netscape bookmarks HTML, downloaded from the list page.
- **Import:** JSON (also the `data/links.json` of the GitHub version), Netscape HTML from any browser, and directly from the browser's own bookmarks through the `bookmarks` permission, requested only when the user chooses that import. Previewed first; rules as in `local-server-spec.md` §6.

### 4.4 Backups

Uninstalling an extension deletes its data, and there is no hook that runs before that happens. So:

- **Automatic backup (opt-in at welcome, on by default):** once a week, and after a bulk save, the service worker writes the JSON export to `Downloads/PagesToReadLater/` with `chrome.downloads` (filename `reading-list-2026-12-13.json`, no Save dialog) and keeps the newest 8. Needs the `downloads` permission, requested when the user turns the switch on.
- **Reminder** on the list page when there has been no backup or export for 30 days.
- A link in the welcome page and in Settings: "Your list lives in this browser. Uninstalling the extension deletes it. Back it up, or turn on Cloud."

### 4.5 Permissions

Ask for little at install, because every permission shows as a warning in the store and on install:

| Permission | When | Why |
|---|---|---|
| `storage`, `unlimitedStorage` | Install | The list |
| `tabs`, `tabGroups` | Install | Save tabs and groups with their titles |
| `contextMenus` | Install | "Save to reading list" |
| `downloads` | Optional, when automatic backups are turned on | Backups |
| `bookmarks` | Optional, when importing browser bookmarks | Import |
| Host `https://app.<domain>/*` | Optional, when signing in to Cloud | Talk to the server |
| `identity` | Optional, when signing in to Cloud | `launchWebAuthFlow` (§5.2) |

No host permissions at install, so the local edition visibly cannot send anything anywhere. The Chrome Web Store privacy section says: no data collected; the list stays in the browser.

### 4.6 Distribution

- **Chrome Web Store** ($5 once). Brave and Vivaldi install from it directly; Opera only with a helper add-on, so it gets its own listing.
- **Opera add-ons** (free), same package, so Opera users install it directly.
- Arc is not a target: it shuts down on 22 December 2026. Its successor, Dia, is Chromium-based and reported to run Chrome Web Store extensions; test before listing it as supported.
- **Microsoft Edge Add-ons** (free), same package.
- Store requirements: a single, clear purpose; a justification for each permission; a privacy policy URL; screenshots.
- **Firefox** later, on Firefox Add-ons (free, signed by Mozilla). Tab groups are supported: `tabs.Tab.groupId` and `tabs.query({ groupId })` since Firefox 138, and the `tabGroups` API (`query`, `get`, group titles) since Firefox 139. Those are exactly the calls `extension/tabs.js` makes, so "save this group" and "save all tabs" with group names as categories work on Firefox 139 and later. Set `strict_min_version` to 139 in the Firefox manifest. Other differences to handle in the port: the background script (Firefox runs MV3 backgrounds as event pages rather than service workers; check the current state), `tab.pendingUrl` (Chrome only, already optional in the code), and a separate extension id and redirect URL (§5.2). Firefox for Android has no tab groups or identity API; it is not a target.
- **Safari** later, if at all: it needs Xcode and the Apple Developer Program (about €99 a year). Safari users are served by the cloud and the bookmarklet.

---

## 5. Cloud edition (paid)

The design of `editions-spec.md` §3 and §5 stays, without the local modes (no tray, no installers, no `--self-host`).

### 5.1 Server

```
https://app.<domain>   ──►  Go server, one process, one machine
                              ├── accounts.db      SQLite: users, sessions, tokens, subscription state
                              ├── users/<uuid>/    links.json + history/ per user
                              └── nightly backup ──► object storage (Cloudflare R2), encrypted, 30 days
https://<domain>       ──►  marketing site, docs, privacy policy (static)
```

- The web UI from `docs/` is embedded with `go:embed` and served at `app.<domain>`.
- **API:** `GET`/`PUT /api/doc` (`ETag`, `If-Match`), history and restore, export and import, `status`, and API tokens (`editions-spec.md` §3.3).
- **Tenant isolation:** the user folder comes only from the session or token, never from the request. A test suite checks that user A can never read or write user B.
- **Server-side checks:** the document's structure, `Inbox` present, every link's category listed. URL normalization stays in the clients, which already do it; porting it to Go (with shared test fixtures) can come later.
- **Host:** one small VM or container with a volume (Hetzner, or Fly.io / Railway), volume snapshots daily, a restore drill before launch.

### 5.2 Accounts

- **Sign-in by email magic link** (Resend or Postmark). Passkeys later.
- Session cookie for the web app: `HttpOnly`, `Secure`, `SameSite=Lax` (`Strict` would sign the user out in the bookmarklet popup, which is a cross-site navigation).
- **The extension uses a bearer token, not the cookie.** "Sign in to Cloud" in the extension uses `chrome.identity.launchWebAuthFlow` (`identity` permission): it opens `app.<domain>/connect`, the user signs in, and the server redirects to the address `chrome.identity.getRedirectURL()` returns, with a one-time code (OAuth-style, with PKCE), which the extension exchanges for a token.
  - **Support:** `launchWebAuthFlow` is part of Chromium, so it works in Chrome, Edge, Brave, Opera and Vivaldi; Microsoft recommends it for Edge. Firefox has had it since version 53. What does *not* work outside Google Chrome is `getAuthToken` (Google-account sign-in), which this design does not use. Safari has no identity API, but Safari uses the bookmarklet, not the extension.
  - **One redirect address per store:** the Chrome Web Store, Edge Add-ons and Opera add-ons give the extension different ids, so `https://<id>.chromiumapp.org/` differs per store, and Firefox has its own address. The server keeps an allow-list of these exact addresses; since we run the sign-in server, no third-party OAuth registration is involved.
  - **Brave:** its Shields block some third-party requests; the flow only talks to our own domain, but test sign-in with Shields on.
  - No `externally_connectable` fallback is needed.
- Tokens are per device, listed and revocable in Settings.

### 5.3 The extension in cloud mode

- Settings has one choice: **This browser only** (local) or **Cloud** (signed in as `name@example.com`).
- In cloud mode the popup, context menu and bulk save write through `ApiStore` to the server.
- **Open reading list** opens `https://app.<domain>` in a tab, rather than the extension page, so the user sees one address on every device.
- **Saves while offline** are queued in `chrome.storage.local` and sent when the connection returns, so a bulk save never loses tabs (and tabs are only closed after the save succeeds, `spec.md` D12).

### 5.4 Saving where there is no extension

| Where | How |
|---|---|
| Safari, and Firefox until the port ships (desktop) | Bookmarklet: opens `app.<domain>/add?url=…&title=…` in a popup, which uses the session cookie. Installed from a page of the web app. |
| Android | The web app installed as a PWA appears in the share sheet (Web Share Target). |
| iPhone, iPad | An Apple Shortcut in the share sheet that calls the API with a token. |

### 5.5 Plans, billing and costs

- **About €30 a year** (or €3 a month), unlimited links for people (fair use). **30-day trial**, no card, then read-only. Export always works.
- Sold through a **merchant of record** (Polar, Paddle or Lemon Squeezy), which handles EU VAT. The Chrome Web Store has no payments of its own.
- **Push the yearly plan:** fixed per-charge fees take about 15–20 % of a €3 monthly charge and about 5 % of €30 a year (check current pricing).
- Cancellation: active until the end of the paid period, then read-only; nothing deleted for 12 months unless the user deletes the account.

| Monthly cost (estimate) | |
|---|---|
| Server with volume | €5–15 |
| Static site | €0 |
| Backup storage | €0–2 |
| Email | €0 at low volume |
| Domain | about €1 |
| **Total** | **about €10–20**, plus the one-off $5 store fee |

Break-even: about 5–10 yearly subscribers.

### 5.6 Legal and privacy

- Privacy policy and terms, with the sub-processors (host, backup storage, email, merchant of record). The local edition's line: nothing leaves the browser.
- Logs never contain URLs or titles.
- Account deletion removes the user's folder at once; backups expire within 30 days.
- Check with a tax adviser how merchant-of-record payouts are declared.

---

## 6. Moving between editions

- **Local → Cloud ("Sync everywhere"):** in the extension, sign in, start the trial or subscribe, and the extension uploads its list. If the cloud account already has links, they are merged with the import rules (duplicates skipped). The local copy stays in the extension as a backup until the user removes it.
- **Cloud → Local:** "Keep a copy in this browser" downloads the cloud list into the extension and switches it to local. Or export JSON from the web app.
- **Several Chromium browsers to Cloud:** each one uploads and merges, which is how the separate local lists become one.
- **GitHub version → either:** import `data/links.json`.

## 7. What a user gets in each edition

| | Local | Cloud |
|---|---|---|
| Directory, categories, tags, search, archive, undo | ✓ | ✓ |
| Save the current tab, context menu | ✓ | ✓ |
| Save all tabs or a tab group, then close them | ✓ | ✓ |
| Export and import, browser bookmarks import | ✓ | ✓ |
| Version history | ✓ | ✓ |
| Automatic backups | To the Downloads folder | Daily, off-site |
| One list for every browser | — | ✓ |
| Phone and tablet | — | ✓ |
| Save from Safari | — | ✓ (bookmarklet) |
| Public or shared collections (later) | — | ✓ |

The free edition has every organizing feature. The paid edition sells reach: every browser, every device, and backups.

## 8. Reuse of the current code

| Files | Status |
|---|---|
| `docs/core.js`, `view.js`, `undo.js`, `motion.js`, CSS, fonts | Kept as they are |
| `docs/app.js`, `docs/ui.js` | Kept, except the GitHub token checks and the Settings form (about 60 lines) |
| `docs/store.js` | Gains `ExtensionStore` and `ApiStore`; `GitHubStore` stays for import |
| `docs/settings.js`, `mountSettings` | Replaced by the edition choice (local or cloud) and the account |
| `docs/*.html` | Content Security Policy: `connect-src 'self' https://app.<domain>` instead of `https://api.github.com`. No inline scripts, so the pages already meet the extension's own policy. |
| `docs/help.html` | Rewritten |
| `docs/add.html`, `bookmarklet.*` | Cloud only (§5.4) |
| `extension/popup.*`, `import.*`, `tabs.js`, `background.js` | Kept; the store comes from the chosen edition instead of the GitHub settings |
| `extension/storage.js`, `manifest.json` | Edition and token instead of the GitHub token; permissions as in §4.5 |
| `scripts/sync-shared.sh` | Copies the whole UI into `extension/app/` |
| `tests/` | Kept; new tests for `ExtensionStore` (with a fake `chrome.storage`) and `ApiStore` |

## 9. Decisions

| # | Decision | Rationale |
|---|---|---|
| X1 | The local edition is the Chrome extension, not an installable server. | One-click install, no signing costs, store discovery, and most of the code exists. |
| X2 | Local data lives in `chrome.storage.local` with `unlimitedStorage`, writes serialized with Web Locks. | Shared by every extension context, survives browser restarts, no size problem; the lock replaces the server's single writer. |
| X3 | Automatic weekly backups to the Downloads folder, opt-in at welcome. | Uninstalling deletes extension data with no warning hook. |
| X4 | The cloud is our own Go server, one process for every user, one folder per user. | Needed for accounts, one list everywhere and payments; cheap and under our control. |
| X5 | The extension talks to the cloud with a per-device bearer token obtained through `launchWebAuthFlow`. | No third-party cookies; revocable per device. |
| X6 | In cloud mode "Open reading list" opens the website, not the extension page. | One address on every device. |
| X7 | The bookmarklet, PWA share target and Apple Shortcut are cloud features. | A web page cannot reach an extension's data; they exist for browsers and devices without the extension. |
| X8 | Host permission for the cloud is optional, requested at sign-in. | A quieter install, and the local edition visibly sends nothing. |
| X9 | Merchant of record, yearly plan first; the Chrome Web Store is only for distribution. | EU VAT handled; the store has no payments. |
| X10 | The free edition keeps every organizing feature. | The paid edition sells reach, not unlocked features. |

## 10. Order of work

1. **Local edition:** `ExtensionStore` with Web Locks and its tests, the UI as an extension page, edition settings without GitHub, export and import (JSON, HTML, browser bookmarks, the GitHub version's file), history, automatic backups, welcome page, permissions as in §4.5. Publish on the Chrome Web Store and Edge Add-ons. **First release, no server.**
2. **Cloud server:** Go server with accounts and magic links, document API, tenant folders and isolation tests, backups and a restore drill, the web app at `app.<domain>`.
3. **Cloud in the extension and billing:** sign-in with `launchWebAuthFlow`, `ApiStore`, "Sync everywhere" with upload and merge, offline queue, merchant-of-record checkout and webhooks, trial and read-only states, privacy policy and pricing page.
4. **Everywhere else:** bookmarklet page, PWA with share target, Apple Shortcut, Firefox port (local and cloud), Opera add-ons listing.

## 11. Open questions

Settled on 2026-12-13: sign-in with `launchWebAuthFlow` works in every target browser (§5.2), and Firefox 139+ supports everything "save this group" needs (§4.6).

1. **Name and domain**, needed for the store listing and the cloud address.
2. **Licence:** open source (AGPL-3.0) or closed. Open source backs the "nothing leaves your browser" promise of the local edition.
3. **Free cloud tier** instead of a trial, for example 200 links.
4. **Merchant of record:** Polar, Paddle or Lemon Squeezy.
5. **Host:** Hetzner or Fly.io / Railway.
6. Do automatic downloads for backups show a download bubble every time, and is that acceptable once a week?
