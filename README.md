# TrakTrak

A reading list you own ([traktrak.link](https://traktrak.link)): a web page we host, with your list kept as one file in your own Google Drive, OneDrive or Dropbox.

Status: planning. The plan is in [user-storage-spec.md](user-storage-spec.md).

## Where this comes from

This project starts from the code of a personal, GitHub-hosted version of the app (without its history or data). That code still stores the list in a GitHub repository through a personal access token; the new version replaces it with the user's own cloud storage.

| Document | What it covers |
|---|---|
| [user-storage-spec.md](user-storage-spec.md) | The product: hosted page, storage adapters, token broker, extension, order of work |
| [editions-spec.md](editions-spec.md), [extension-cloud-spec.md](extension-cloud-spec.md), [local-server-spec.md](local-server-spec.md) | Earlier proposals (Go server, extension-only), superseded |
| [spec.md](spec.md) | The web UI, data model, bookmarklet and Chrome extension as built for the GitHub version |

## Layout

- `docs/` — the web UI: plain HTML, CSS and vanilla JS modules, no build step.
- `extension/` — Chrome extension (Manifest V3). `extension/shared/` holds copies of shared files from `docs/`.
- `tests/` — unit tests for the shared modules.
- `scripts/sync-shared.sh` — copies the shared files into `extension/shared/`.

## Develop

- Test: `node --test tests/*.test.mjs`
- Serve the UI: `python3 -m http.server 8000 -d docs` (until the storage adapters exist, it still needs a GitHub token in Settings).
- After editing `docs/core.js`, `store.js`, `ui.js` or `base.css`, run `scripts/sync-shared.sh`.
