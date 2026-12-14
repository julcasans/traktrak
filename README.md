# TrakTrak

A reading list you own ([traktrak.link](https://traktrak.link)): a web page we host, with your list kept as one file in your own Google Drive, OneDrive or Dropbox.

Status: planning. The plan is in [user-storage-spec.md](user-storage-spec.md).

## Where this comes from

This project starts from the code of a personal, GitHub-hosted version of the app (without its history or data). That code still stores the list in a GitHub repository through a personal access token; the new version replaces it with the user's own cloud storage.

| Document | What it covers |
|---|---|
| [user-storage-spec.md](user-storage-spec.md) | The product: hosted page, storage adapters, token broker, extension, order of work |
| [chrome-web-store.md](chrome-web-store.md) | The extension's store listing: texts, permission justifications, privacy answers, how to publish |
| [dropbox-spec.md](dropbox-spec.md) | Guide: creating the Dropbox app, its keys, and how the page, the token broker and Dropbox talk |
| [google-drive-spec.md](google-drive-spec.md) | Guide: the Google Cloud project and OAuth client, their keys, and the Drive flows |
| [onedrive-spec.md](onedrive-spec.md) | Guide: the Microsoft Entra app registration, its keys, and the OneDrive flows |
| [editions-spec.md](editions-spec.md), [extension-cloud-spec.md](extension-cloud-spec.md), [local-server-spec.md](local-server-spec.md) | Earlier proposals (Go server, extension-only), superseded |
| [spec.md](spec.md) | The web UI, data model, bookmarklet and Chrome extension as built for the GitHub version |

## Layout

- `docs/` — the web UI: plain HTML, CSS and vanilla JS modules, no build step.
- `functions/auth/` — the token broker (a Cloudflare Pages Function).
- `extension/` — Chrome extension (Manifest V3): saves tab groups through the hosted page, with no storage code of its own. `extension/shared/` holds copies of shared files from `docs/`.
- `tests/` — unit tests for the shared modules.
- `scripts/sync-shared.sh` — copies the shared files into `extension/shared/`.
- `scripts/pack-extension.sh` — builds the Chrome Web Store zip in `dist/` ([chrome-web-store.md](chrome-web-store.md)).

## Develop

- Test: `node --test tests/*.test.mjs`
- Run the page and the token broker together: `node scripts/dev.mjs`, then open http://localhost:8788 (use `localhost`, not `127.0.0.1`). Copy `.dev.vars.example` to `.dev.vars` and fill it in for the providers you want to try; §4–5 of [dropbox-spec.md](dropbox-spec.md), [google-drive-spec.md](google-drive-spec.md) and [onedrive-spec.md](onedrive-spec.md) explain where each value comes from. A provider without keys shows "not set up on this server" when chosen. The broker is loaded when the server starts: restart it after editing `functions/`.
- Deploy: Cloudflare Pages with `wrangler.toml` (static `docs/`, broker in `functions/`); set the same variables as encrypted environment variables.
- After editing `docs/core.js` or `base.css`, run `scripts/sync-shared.sh`.
- Extension: load `extension/` unpacked in `chrome://extensions` (Developer mode). An unpacked copy opens the dev server (`http://localhost:8788`) instead of `app.traktrak.link`.
