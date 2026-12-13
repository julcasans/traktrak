# Pages to Read Later — Editions

A reading list you own, in two editions:

- **Local** (free): an installable app that runs a small server on your computer and keeps your list in a folder on your disk.
- **Cloud** (paid): the same app, hosted, reachable from every device.

Status: planning. The plan is in [editions-spec.md](editions-spec.md).

## Where this comes from

This project starts from the code of a personal, GitHub-hosted version of the app (without its history or data). That code still stores the list in a GitHub repository through a personal access token; the editions replace that storage with a Go server.

| Document | What it covers |
|---|---|
| [editions-spec.md](editions-spec.md) | The product: Local and Cloud editions, shared core, billing, what is reused (§10), order of work |
| [local-server-spec.md](local-server-spec.md) | First draft of the local server; still the basis for its details |
| [spec.md](spec.md) | The web UI, data model, bookmarklet and Chrome extension as built for the GitHub version |

## Layout

- `docs/` — the web UI: plain HTML, CSS and vanilla JS modules, no build step.
- `extension/` — Chrome extension (Manifest V3). `extension/shared/` holds copies of shared files from `docs/`.
- `tests/` — unit tests for the shared modules.
- `scripts/sync-shared.sh` — copies the shared files into `extension/shared/`.

## Develop

- Test: `node --test tests/*.test.mjs`
- Serve the UI: `python3 -m http.server 8000 -d docs` (until the Go server exists, it still needs a GitHub token in Settings).
- After editing `docs/core.js`, `store.js`, `ui.js` or `base.css`, run `scripts/sync-shared.sh`.
