# Pages to Read Later — Local and Cloud Editions

> Superseded by [user-storage-spec.md](user-storage-spec.md). Kept as history.

Status: proposal, 2026-12-13. Supersedes the cloud part (§11) of `local-server-spec.md` and changes some of its local decisions (see §9). Written in English to match `spec.md`.

Two editions of the same product:

| | **Local** (free) | **Cloud** (paid) |
|---|---|---|
| Who it is for | Anyone who wants the list on their own computer, technical or not | People who want it on every device, phone included, with nothing to run |
| What the user runs | An installable app: a small Go server with a tray icon, started at login | Nothing: a browser |
| Who writes the data | The app, on the user's computer | The same server code, on our machine |
| Data | A folder on the user's disk | A folder per user on our server, backed up daily |
| Browsers | Every browser on that computer shares one list | Every browser and device |
| Needs the local app? | Yes, it *is* the local app | **No** |
| Price | Free, forever | Yearly subscription (about €30 a year), 30-day trial |

Both editions run **the same Go server, the same web UI, the same API and the same data format**. Cloud is the local server plus four things: accounts, many users on one process, billing and operations. Moving between editions is export and import of one JSON file.

The data is always written by the server, never kept in the browser (§9, E6).

---

## 1. Why the cloud edition is "everything in the cloud"

The cloud edition does **not** require the local app. The local app plus cloud data was considered and rejected:

- The main reason to pay is reaching the list from **any device**. A phone cannot reach a server on a laptop, so the cloud would need its own web UI anyway, and then the local app adds nothing.
- Requiring an install would shrink the paying audience.
- Two moving parts per customer (local app and cloud store) doubles support and sync bugs.

A later, optional "connect the local app to a cloud account" (the local app as an offline copy that syncs) is listed in §8. It is not needed for v1.

## 2. Why one shared cloud service, not one instance per customer

`local-server-spec.md` §11 proposed one container and one volume per customer. At a price of about €3 a month that does not work:

- **Cost:** even the smallest always-on container with a volume costs about $2 to $5 a month per customer on Fly.io, Railway or Render. That is most or all of the revenue.
- **Operations:** provisioning, upgrades, backups, monitoring and deletion multiplied by every customer, by one person.

Instead, **one server process serves every customer, and each customer's data is its own folder.** That keeps the isolation the instance model wanted (one customer's data is never in the same file as another's; export and deletion are per folder) at a fixed cost of a few euros a month, whatever the number of customers. No per-customer subdomain is needed: everyone uses `app.<domain>`, and the login decides whose folder is used.

---

## 3. Shared core

### 3.1 Server

One Go binary, `ptrl` (name to be chosen), with the web UI from `docs/` embedded through `go:embed`.

```
ptrl                        # local app: tray icon, server on 127.0.0.1, one user, no login
ptrl serve                  # local server without the tray (Docker, terminal, NAS)
ptrl serve --self-host      # local server on a home server: listens on the LAN, password login
ptrl serve --cloud          # cloud: many users, accounts, billing webhooks
```

The cloud flag only adds packages (accounts, tenants, billing). The storage, API and UI code is the same.

### 3.2 Storage: one document per user

Keep the existing data model: one `links.json` document (`spec.md` §4), `"version": 1`, in one folder:

```
<data folder>/
├── links.json            the document
├── history/              the last 50 versions, named by timestamp (undo, restore)
└── config.json           local edition only: port, language
```

In the cloud the same layout lives under `<data dir>/users/<user-uuid>/`.

- **Atomic writes:** write `links.json.tmp`, fsync, rename. A crash never leaves a truncated file.
- **One writer:** a per-user mutex in the process, and a lock file so a second local instance does not start.
- **Size:** a link is about 300 bytes, so 10 000 links is about 3 MB. Rewriting the whole file per change is fine at that size. If it stops being fine, the `Store` interface gets a SQLite implementation (pure Go driver, `modernc.org/sqlite`) without changing the API.
- **History replaces git history** as the undo and audit log.
- The server validates every document it receives (schema, `Inbox` present, every link's category listed, URLs normalized with the `docs/core.js` rules). The Go code needs a port of those rules, checked against the same test cases.

### 3.3 API

The web app's storage module (`docs/store.js`) already works on whole documents: `load()` returns the document and its `sha`, `commit(apply)` re-reads, applies the change and writes with that `sha`, retrying on conflict. The server copies that protocol, so **the front end needs only a second store adapter, not a rewrite**:

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/doc` | The document, with an `ETag` (its version) |
| PUT | `/api/doc` | Replace the document. Requires `If-Match: <ETag>`; `412` if it changed (the adapter retries, as it does for GitHub's `409`/`422`). Body also carries the change message (`add: Example article`), kept in `history/` |
| GET | `/api/history` | Saved versions with their messages |
| POST | `/api/history/:id/restore` | Restore a version (itself a new version, so it can be undone) |
| GET | `/api/export?format=json\|html` | Lossless JSON, or Netscape bookmarks HTML |
| POST | `/api/import` | JSON or Netscape HTML, previewed first (`local-server-spec.md` §6 rules) |
| GET | `/api/status` | Version, edition, data location, last save |
| GET/POST/DELETE | `/api/tokens` | API tokens for the extension and scripts (§3.5) |

Granular endpoints (`POST /api/links`, and so on) can come later for third-party clients. The UI does not need them.

### 3.4 Front end

- `docs/store.js` gets `createApiStore({ baseUrl, token })` next to `createStore` (GitHub), with the same `load`/`commit`/`test` interface.
- Served by the Go server, the UI always uses `ApiStore`. Settings shows the edition and where the data is, instead of the GitHub token form.
- The GitHub setup can stay for people who already use it, or be retired after the importer (§7).
- `add.html` (bookmarklet popup) is unchanged: it is served from the same origin as the API.

### 3.5 Clients: bookmarklet and Chrome extension

- **Bookmarklet:** opens `<server>/add?url=…&title=…` in a popup, as today. Local: `http://127.0.0.1:8765`. Cloud: `https://app.<domain>`. The page uses the session cookie (cloud) or nothing (local, same origin).
- **Chrome extension:** keep it in both editions. Bulk-saving tab groups is the feature competitors lack, and it is the best answer to "I have 68 tabs open". It calls the API with a **bearer token** created in Settings → Tokens (one per device, revocable). The local app can also hand the token to the extension during setup, so non-technical users do not copy it by hand. Host permissions: `http://127.0.0.1/*` and `https://app.<domain>/*`, plus an optional permission for a self-hosted address.
- **Phone (cloud):** the web app as an installable PWA, with a Web Share Target so Android's share sheet can save a link; an Apple Shortcut for iOS.

---

## 4. Local edition (free)

An installable app for people who are not technical. `local-server-spec.md` §1–§10 stays the basis, including the tray menu (§7) and start at login (§8). Changes and additions:

### 4.1 What the user sees

1. Downloads the installer for their system from the website and runs it.
2. The app starts, puts an icon in the menu bar (macOS) or system tray (Windows, Linux), and opens the reading list in the default browser.
3. A first-run page in the list walks through installing the bookmarklet and, in Chrome, the extension.
4. From then on it starts at login and stays out of the way.

### 4.2 Install without administrator rights

Everything installs for the current user only, so it works on machines where the user is not an administrator:

| OS | Installs to | Starts at login with |
|---|---|---|
| macOS | Drag the `.app` from a `.dmg` to `Applications`, or to `~/Applications` without admin rights | A LaunchAgent in `~/Library/LaunchAgents/`, or the Login Items API |
| Windows | Per-user installer (for example Inno Setup with `PrivilegesRequired=lowest`) into `%LOCALAPPDATA%\Programs\` | The per-user `Run` key in `HKCU` |
| Linux | AppImage (no install), or `.deb` for those who want it | A systemd user unit, or an autostart `.desktop` file |

Accepted limit: computers whose administrator blocks unknown apps entirely (common on company laptops) cannot run it. Those users are pointed to the cloud edition.

### 4.3 Signing and distribution

For non-technical users, unsigned apps are a dead end: macOS blocks them behind a System Settings override, and Windows SmartScreen shows a warning most people will not click through. So the installers are signed:

| OS | What is needed | Cost (check current prices) |
|---|---|---|
| macOS | Apple Developer Program, Developer ID signature and notarization | about €99 a year |
| Windows | A code-signing service or certificate (for example Azure Artifact Signing, or an OV certificate). SmartScreen warnings fade as downloads build reputation | about €10 a month for the service, or €200–400 a year for a certificate |
| Linux | No signing required | — |

Also published, for technical users: binaries on GitHub Releases, a Homebrew formula, and a Docker image (`ptrl serve`, no tray) for a NAS or home server.

**Build:** the tray library uses native code (cgo) on macOS and Windows, so each platform builds on its own CI runner (GitHub Actions has macOS, Windows and Linux runners) instead of cross-compiling from one machine.

### 4.4 Updates

- The app checks a static version file on the website once a day and shows "A new version is available" in the tray menu and in the web UI, with a download link.
- No silent auto-update in the first release. A built-in updater (Sparkle on macOS, or a self-replacing binary) can come later.
- Every version must read every older `links.json` (`version` field, migrations in code).

### 4.5 Address

- Fixed port **8765** on `127.0.0.1`. If it is busy, the tray says so and the settings let the user pick another, rather than silently moving to the next free port: the bookmarklet and the extension hard-code the address, and a port that drifts breaks them without warning. Changing the port shows "reinstall the bookmarklet" with the new one.

### 4.6 Self-host mode (optional, technical users)

`ptrl serve --self-host` listens on the LAN instead of `127.0.0.1` and turns on a single-user password login (the same session code the cloud uses). Documented for use behind Tailscale or a reverse proxy with HTTPS. It gives technical users access from several devices for free.

### 4.7 Security (additions to `local-server-spec.md` §10)

- Requests with a valid bearer token (extension) skip the `Origin` check; the browser never sends that token on its own, so cross-site requests cannot use it.
- Test that the bookmarklet popup from an HTTPS page to `http://127.0.0.1` still opens in current Chrome (Local Network Access permission), Safari and Firefox. It is a top-level navigation, which those rules do not block today; confirm before release.

---

## 5. Cloud edition (paid)

### 5.1 Architecture

```
https://app.<domain>   ──►  ptrl serve --cloud   (one process, one machine)
                              ├── accounts.db      SQLite: users, sessions, tokens, subscription state
                              ├── users/<uuid>/    one folder per user (§3.2)
                              └── nightly backup ──► object storage (Cloudflare R2), encrypted
https://<domain>       ──►  marketing site, docs and local-edition downloads (static)
```

- **Host:** one small VM or container with a persistent volume. Options: Hetzner (cheapest, more to run yourself), Fly.io or Railway (simpler deploys, volume snapshots). Start with one; a bookmark service for thousands of users fits on one machine.
- **Tenant isolation:** the user folder comes **only** from the session or token, never from a URL or body field. One test suite checks that user A can never read or write user B.
- **Backups:** volume snapshots daily (host feature) plus a nightly `restic` or `rclone` copy of `users/` and `accounts.db` to R2, encrypted, kept 30 days. A restore drill before launch.

### 5.2 Accounts and sessions

- **Sign-in by email magic link** (sent through Resend or Postmark). Passkeys later.
- Session cookie: `HttpOnly`, `Secure`, **`SameSite=Lax`**, not `Strict` as `local-server-spec.md` §11.3 proposed. The bookmarklet opens the popup from another site, which is a cross-site navigation: a `Strict` cookie is not sent on it, so the user would look signed out in the popup. `Lax` is sent on top-level navigations; state-changing requests are protected by the `Origin` check and `If-Match`.
- Account deletion removes the user's folder at once; their files disappear from backups when those expire (30 days), and the privacy policy says so.

### 5.3 Plans and billing

- **Cloud: about €30 a year** (or €3 a month), close to url.space ($30 a year) and Raindrop Pro. Unlimited links for people (fair use).
- **30-day free trial**, no card needed, then read-only until the user subscribes. Export always works, also after the trial or a cancellation.
- **Merchant of record**: Polar, Paddle or Lemon Squeezy. It sells to the customer, charges and pays EU VAT (VAT OSS), and pays you. Without one, selling to consumers across the EU means registering and filing VAT yourself.
- **Push the yearly plan.** Card fees are roughly a percentage plus a fixed 40–50 cents per charge (check the provider's current pricing). On a €3 monthly charge that is about 15–20 % of the price; on €30 a year it is about 5 %.
- Billing state comes from the provider's webhooks into `accounts.db`. The server enforces the limits; the hosting does not.
- **On cancellation:** stays active until the end of the paid period, then read-only. Nothing is deleted for 12 months unless the user deletes the account.

### 5.4 Running costs (estimate)

| Item | Monthly |
|---|---|
| Cloud VM or container with volume | €5–15 |
| Static hosting for the website and downloads | €0 (Cloudflare Pages, GitHub Pages or similar) |
| Object storage for backups | €0–2 |
| Transactional email | €0 at low volume |
| Domain | about €1 |
| Code signing for the local edition (macOS and Windows, §4.3) | about €10–40 |
| **Total** | **about €20–60**, fixed |

Break-even is about 10–25 yearly subscribers. Fees are per payment, not fixed. Code signing is the main cost of the free edition; the rest of the local edition costs nothing to serve, however many people use it.

### 5.5 Legal (EU)

- Privacy policy and terms, including the list of sub-processors (host, backup storage, email, merchant of record). The local edition's note is short: the data stays on the user's computer; the only network request is the daily version check.
- A data processing agreement is only needed for business customers; consumers need the privacy policy.
- Logs never contain URLs or titles, only counts, timings and errors.
- Check with a tax adviser how the merchant-of-record payouts are declared where you live.

### 5.6 Operations

- Deploys: build the image in CI from a tag, deploy, health check, roll back on failure.
- Schema migrations run when a user's document is opened (the `version` field), so there is no big-bang migration across every user. The local app migrates the same way.
- Uptime check and error alerts (for example Grafana Cloud free tier or Better Stack).

---

## 6. What a user gets in each edition

| Feature | Local | Cloud |
|---|---|---|
| Directory, categories, tags, search, archive, undo | ✓ | ✓ |
| Bookmarklet (any browser) | ✓ | ✓ |
| Chrome extension, bulk-save tab groups | ✓ | ✓ |
| Export and import (JSON, browser bookmarks) | ✓ | ✓ |
| Version history and restore | ✓ (on disk) | ✓ (plus daily off-site backups) |
| One list for every browser on the computer | ✓ | ✓ |
| Works offline | ✓ | — |
| Install anything | Yes, no admin rights needed | No |
| Any device, phone | Self-host mode only | ✓ |
| Always on | While the computer is on | ✓ |
| Public or shared collections (later) | — | ✓ |

Every core feature is in the free edition: the paid edition sells reach across devices, convenience and backups, not features locked away.

## 7. Moving between editions

- **Local → Cloud:** Export JSON, sign up, Import. Later a "Move to cloud" button in the local app can do both steps.
- **Cloud → Local:** Export JSON, install the app, Import.
- **GitHub version → either:** import `data/links.json` directly (same format).

## 8. Later, not in v1

- Local app as an offline copy that syncs with a cloud account (the Obsidian Sync model). Needs conflict handling across devices; only worth it if users ask.
- Public and password-protected collections with an RSS feed (url.space charges for exactly this).
- Built-in auto-update for the local app.
- Granular API and API docs for third-party clients (Raycast, Shortcuts).
- Firefox and Safari extensions.

---

## 9. Decisions

| # | Decision | Rationale |
|---|---|---|
| E1 | Cloud edition is fully hosted; no local app required. | Paying is for reaching the list from every device, phones included, and for not running anything. |
| E2 | One multi-user server process, one data folder per user. | One instance per customer costs about as much as a €3 subscription and multiplies operations. |
| E3 | Same Go binary, UI, API and data format in both editions. | Written once; moving between editions is one file. |
| E4 | Document API with `ETag`/`If-Match` mirroring the current GitHub protocol. | The front end only needs a second store adapter. |
| E5 | Keep the JSON document; SQLite only behind the same interface if size demands it. | Matches the current model and the "own a plain file" promise. |
| E6 | Data is always written by the Go server. No browser-only edition: no data in IndexedDB or OPFS, no plain static servers (`python -m http.server`, `npx http-server`). | A static server cannot write files. Browser storage gives one list per browser, is tied to the exact address and port, can be deleted by Safari after 7 days without use, and writing to a user's file works only in Chromium browsers. |
| E7 | The local edition is an installable app for non-technical users: tray, start at login, per-user install without admin rights, signed installers. | It must work for people who will never open a terminal; unsigned apps are blocked or scary on macOS and Windows. |
| E8 | Also ship the plain binary, a Homebrew formula and a Docker image. | Technical users and home servers, at no extra cost. |
| E9 | Keep the Chrome extension in both editions, authenticated with per-device tokens. | Bulk-saving tab groups is the differentiator. |
| E10 | `SameSite=Lax` session cookie in the cloud. | `Strict` breaks the bookmarklet popup, which is a cross-site navigation. |
| E11 | Sell through a merchant of record, yearly plan first. | VAT handled for EU consumers; fixed per-charge fees punish monthly billing. |
| E12 | Free edition has every core feature. | The paid edition sells reach and convenience; nothing is held back to force upgrades. |

## 10. Reuse of the current code

This product is a separate project. It starts from a copy of the personal GitHub version's code (the `editions` branch of `pages-to-read-later`, created without that repository's history, which is mostly commits of saved links) and becomes its own repository.

Almost all of the current code carries over: the web UI becomes the files the Go server embeds and serves. Only storage and its settings are specific to GitHub, about 150–200 of some 1 840 lines of JavaScript.

### 10.1 Kept as it is

| Files | What they do |
|---|---|
| `docs/core.js` | Data model, URL normalization, duplicates, import, validation |
| `docs/view.js`, `undo.js`, `motion.js` | Routing, filters, undo, view transitions |
| `docs/app.js` | The directory page, except the token checks and Settings (about 20 lines) |
| `docs/ui.js` | Add form, tag input, category picker, messages; everything except `mountSettings` |
| `docs/add.html`, `add.js`, `bookmarklet.html`, `bookmarklet.js`, `index.html`, CSS, fonts | Pages, bookmarklet and styles |
| `extension/tabs.js`, `import.js`, `popup.js`, `background.js` | Tab-group import, popup, context menu |
| `tests/` | Unit tests of the shared modules |

### 10.2 Changed

| Files | Change |
|---|---|
| `docs/store.js` | Add `createApiStore({ baseUrl, token })` with the same `load`/`commit`/`test` interface (§3.4). `DEFAULTS` stops pointing at a personal repository. |
| `docs/settings.js`, `mountSettings` in `docs/ui.js`, token checks in `docs/app.js` and `docs/add.js` | The GitHub token form becomes a page that shows the edition and where the data is; in the cloud, the signed-in account. |
| `docs/index.html`, `docs/add.html` | Content Security Policy: `connect-src https://api.github.com` becomes `connect-src 'self'`. |
| `docs/help.html` | Rewritten: it explains GitHub tokens and cloning the personal repository. |
| `extension/storage.js`, `extension/manifest.json` | Server address and server token instead of the GitHub token; host permissions for `127.0.0.1` and the cloud domain (§3.5). |
| `README.md` | Describes the new project. |

### 10.3 Kept or dropped later

- `scripts/sync-shared.sh` and `extension/shared/` stay: Chrome still cannot load files outside the extension folder.
- `createStore` (GitHub) can stay as an optional adapter for people who want that setup, or be removed once nobody uses it.
- `data/links.json` is not copied: it is personal data. It imports as is into either edition (§7).

### 10.4 Written new

- The Go server (§3), including the rules from `docs/core.js` that the server must check. To keep the two from drifting, the cases in `tests/core.test.mjs` move to a shared fixture file that both the JavaScript and the Go tests read. A cheaper first step: the server checks only the document's structure, and URL normalization stays in the browser and the extension, which already do it.
- The tray app, installers, accounts, billing and operations (§4, §5).

## 11. Order of work

1. **Server core:** Go `Store`, document API, Go port of URL normalization with shared test cases, `createApiStore` in the front end, export and import, history, bookmarklet, extension tokens, GitHub importer. Result: the existing UI running on `ptrl serve`. Release it early as a binary, Homebrew formula and Docker image to get feedback from technical users.
2. **Installable local app:** tray icon and menu, start at login, first-run page, per-user installers, signing and notarization, version check. macOS first, then Windows, then Linux.
3. **Cloud:** accounts and magic links, tenant folders and isolation tests, merchant-of-record integration, trial and read-only states, backups and a restore drill, privacy policy, landing page with pricing and downloads.
4. **Polish:** PWA and share target for phones, self-host mode, built-in updater.

## 12. Open questions

1. **Licence:** open source (AGPL-3.0 keeps others from running a closed hosted copy; url.space is open source too) or closed.
2. **Windows signing:** which service or certificate an individual developer in your country can get, and at what price.
3. **Tray library:** `fyne.io/systray` or another; confirm it works on macOS, Windows and the main Linux desktops (GNOME needs an extension for tray icons).
4. **Free cloud tier** instead of a trial, for example 200 links, as an entry point for people who cannot or will not install the local app. Decide after the trial's conversion numbers.
5. **Merchant of record:** Polar, Paddle or Lemon Squeezy (fees, payout country, payout currency).
6. **Host:** Hetzner or Fly.io/Railway.
7. **Name and domain** for the product.
8. Does Chrome's Local Network Access change how a bookmarklet popup to `127.0.0.1` behaves (§4.7)?
