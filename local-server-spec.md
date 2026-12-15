# Pages to Read Later — Local Server App Specification

> Superseded by [user-storage-spec.md](user-storage-spec.md). Kept as history.

Status: proposal. Written in English to match `spec.md`.

This document covers the **local mode** (option 1 of the product tiers): a small desktop app that runs a web server on the user's machine, serves the reading-list UI, stores the data in a file, and exposes export and import. It also sketches the **paid cloud version**, which reuses the same server.

---

## 1. Goals

- Install once; the reading list is always available at a fixed local address.
- Save pages from any browser through the bookmarklet, with no GitHub account and no token.
- Own the data: a plain JSON file on disk, with backups and export.
- Run on **Windows, macOS and Linux** from the same codebase.
- Be the same server the cloud version runs, so the UI and API are written once.

## 2. Non-goals (for now)

- Syncing between devices (use export and import, or a synced folder).
- Multiple users on one installation.
- Fetching or archiving page content.
- A browser extension.

---

## 3. Architecture

```
pages-to-read-later-server   (single binary, one per OS)
├── HTTP server   bound to 127.0.0.1 only
├── Web UI        the existing docs/ app, served as static files
├── API           /api/* (JSON), used by the UI and the bookmarklet popup
├── Storage       links.json in the data directory, atomic writes, backups
└── Tray icon     Open, Pause, Quit; starts at login
```

### 3.1 Implementation language

**Go**, compiled to one binary per platform:

- Single file, no runtime to install (the user should never need Node or Python).
- Cross-compiles to Windows, macOS (Intel and Apple Silicon) and Linux from one machine.
- Standard library covers the HTTP server, file I/O and JSON.
- A tray library (for example `fyne.io/systray` or `github.com/getlantern/systray`) provides the icon and menu. Verify it on all three OSes before committing to it.

The web UI stays as the vanilla JS in `docs/`, embedded in the binary with `go:embed`.

### 3.2 Address

- Bind to `127.0.0.1`, not `localhost`, to avoid IPv6 surprises.
- Default port **8765**. If it is busy, try the next free port up to 8775 and save the chosen port in the config file.
- Open the UI at `http://127.0.0.1:<port>/`.

### 3.3 Data directory

| OS | Data directory |
|---|---|
| macOS | `~/Library/Application Support/PagesToReadLater/` |
| Windows | `%APPDATA%\PagesToReadLater\` |
| Linux | `$XDG_DATA_HOME/pages-to-read-later/` (default `~/.local/share/pages-to-read-later/`) |

Contents:

- `links.json` — the data (same schema as `spec.md` §4).
- `backups/` — the last 20 versions of `links.json`, named by timestamp.
- `config.json` — port, language and other settings.
- `server.log` — rotated, small.

---

## 4. Storage

- **Schema:** the `links.json` format from `spec.md` §4, with `"version": 1`. Migrations go in code when the version changes.
- **Atomic writes:** write `links.json.tmp`, flush and fsync, then rename over `links.json`. Stopping the server mid-write must never leave a truncated file.
- **Backups:** before each write, copy the current file to `backups/` and prune to the newest 20.
- **Concurrency:** one process owns the file. A lock file (`server.lock`) stops a second instance from starting.
- **Undo:** the backups double as undo. Restoring one is an import (section 6).

---

## 5. API

All endpoints are on `127.0.0.1`, JSON in and out.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/links` | Full list (active and archived) |
| POST | `/api/links` | Add a link (URL, title, category, tags, note) |
| PATCH | `/api/links/:id` | Edit, archive or restore a link |
| DELETE | `/api/links/:id` | Delete a link |
| GET | `/api/categories` | Categories |
| PUT | `/api/categories` | Replace the category list (rename, add, remove) |
| GET | `/api/export?format=json` | Download the full JSON |
| GET | `/api/export?format=html` | Download a Netscape bookmarks HTML file |
| POST | `/api/import` | Import (section 6) |
| GET | `/api/status` | Version, port, data directory, last save time |

The bookmarklet opens `http://127.0.0.1:<port>/add?url=...&title=...` in a popup. That page calls `POST /api/links`. It is served from the same origin, so no CORS is needed.

Duplicate handling: URLs are normalized with the same rules as `docs/core.js` (remove `utm_*`, `fbclid`, `gclid` and other trackers) before comparison.

---

## 6. Export and import

### 6.1 Export

- **JSON:** the full `links.json`, lossless. This is the backup format.
- **HTML (Netscape bookmarks):** a file any browser can import. Categories become folders, tags are kept as the `TAGS` attribute. Archived links are included in a separate folder so nothing is lost.

### 6.2 Import

- **JSON:** accepted only if its `version` is known. Shown as a preview first (counts of new, duplicate and conflicting links).
- **HTML (Netscape bookmarks):** folders become categories, and links with no folder go to `Inbox`.

Import rules:

1. Normalize every URL.
2. A URL that already exists is skipped by default. The user can choose "overwrite" for JSON imports.
3. The import is one write, so it creates one backup and can be undone by restoring that backup.
4. Imports never delete existing links that are not in the file.

Importing the browser's tab groups is not part of this document. It was the purpose of the extension, which is out of scope for now.

---

## 7. Tray app behavior

- Starts at login (section 8) and runs in the background.
- Menu: **Open reading list**, **Copy bookmarklet** (opens the bookmarklet install page), **Export**, **Import…**, **Open data folder**, **Quit**.
- **Quit** stops the server until the next login. The menu does not offer pause, to keep the model simple.
- If the port changes, the menu item and the bookmarklet page show the new address.

---

## 8. Start at login

| OS | Mechanism |
|---|---|
| macOS | LaunchAgent plist in `~/Library/LaunchAgents/`, `RunAtLoad` and `KeepAlive` |
| Windows | Entry in the per-user Run key or a scheduled task at logon; no admin rights needed |
| Linux | systemd user unit (`~/.config/systemd/user/`), `enable --now`; fallback: an autostart `.desktop` file for desktops without systemd |

The installer registers the mechanism. The uninstaller removes it.

---

## 9. Installation and distribution

- **macOS:** `.pkg` or a signed `.app` in a `.dmg`. Without an Apple Developer ID and notarization, Gatekeeper blocks the app. That account has a yearly cost.
- **Windows:** an `.msi` or an installer built with Inno Setup. Without a code-signing certificate, SmartScreen shows a warning. The certificate has a yearly cost.
- **Linux:** a `.deb` and an AppImage, plus a plain tarball for other distributions. No signing required for a first release.
- **Updates:** a version check against a static file on the project site, with a "download the new version" prompt. No silent auto-update in the first release.

---

## 10. Security

- Bind to `127.0.0.1` only. Never `0.0.0.0`.
- Reject any request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>`. This blocks DNS rebinding.
- For state-changing requests (POST, PATCH, DELETE, PUT, import), require an `Origin` header that matches the app's own origin. This blocks cross-site requests from other web pages.
- Send no `Access-Control-Allow-Origin` header. Same-origin only.
- No token is stored. The local server has no remote account.
- The data file is readable by the user account only (file mode `0600` on macOS and Linux).

---

## 11. Cloud version (paid)

The cloud version runs **the same server** for each customer, on a host the operator controls. It is not a multi-user app: each customer gets their own instance, their own data directory and their own address.

### 11.1 What changes compared with local mode

| Concern | Local | Cloud |
|---|---|---|
| Address | `127.0.0.1:<port>` | `https://<customer>.<domain>` |
| Access | No login; only that machine can reach it | Login required (email magic link or passkey) |
| Storage | Local file | Persistent volume per instance, same `links.json` |
| Backups | Local `backups/` | Operator-run daily snapshots, retained 30 days |
| Bookmarklet | Popup to `127.0.0.1` | Popup to the customer's HTTPS address |
| Start and stop | Tray and autostart | Always on; the operator restarts it |

The API stays the same. The cloud adds a login layer in front of it, plus HTTPS and a domain.

### 11.2 Hosting

- One container image of the server per customer, deployed to a provider such as Fly.io, Railway, Render or AWS (ECS or Lightsail). The image is the same binary used locally, run with a flag that binds to `0.0.0.0` behind TLS.
- Each instance has a persistent volume for its data directory.
- The operator must never see the data except to support or restore it, and this should be stated in the terms of service.

### 11.3 Authentication

- Email magic link is the simplest option for non-technical users. A session cookie, `HttpOnly`, `Secure`, `SameSite=Strict`.
- A passkey can be added later.
- The bookmarklet popup needs a session too, so it must run on the customer's own domain. Cross-site cookies are blocked in modern browsers, so the popup must be opened from the same site as the login.

### 11.4 Billing

- Monthly or yearly subscription, billed through a payment provider (for example Stripe).
- Free tier options from `spec.md` (1000 links) can be kept as a limit in the server, not in the hosting.
- On cancellation: keep the data for a grace period, then delete it. Export is always available during the grace period.

### 11.5 Operating the service

- Each customer is an instance: provisioning, backup, upgrade and deletion must be automated per instance.
- Upgrades roll out by image version. The same JSON schema must migrate forward.
- Logs must never contain link titles or URLs, only counts and errors.

### 11.6 Privacy

- Data stays on the customer's instance and is encrypted at rest by the hosting provider.
- Deletion must be complete when the customer asks, including backups after the retention period.
- A privacy policy and a data processing agreement are needed before taking payments from users in the EU.

---

## 12. Open questions

1. **Tray library and Go:** confirm the tray library works on all three OSes, especially Linux desktops.
2. **Address:** `127.0.0.1:8765` or a `*.localhost` name. `*.localhost` needs a test on Safari.
3. **Signing budget:** Apple Developer ID and a Windows code-signing certificate, or ship unsigned with instructions.
4. **Cloud login:** magic link or passkeys first.
5. **Hosting provider** for the cloud version, and whether each customer pays the operator's costs.
6. **Import of the old GitHub data:** an importer from `data/links.json` for users who move from the GitHub version.
