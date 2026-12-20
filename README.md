# TrakTrak

A reading list you own ([traktrak.link](https://traktrak.link)): a web page we host, with your list kept as one file in your own Google Drive, OneDrive or Dropbox.

Status: the app, the token broker, the three storage adapters, the extension and the public site are built; not launched yet. What is left is in [launch-plan.md](launch-plan.md); the product is described in [user-storage-spec.md](user-storage-spec.md).

## Where this comes from

This project starts from the code of a personal, GitHub-hosted version of the app, which stores the list in a GitHub repository through a personal access token. TrakTrak keeps it in the user's own cloud storage instead.

| Document | What it covers |
|---|---|
| [user-storage-spec.md](user-storage-spec.md) | The product: hosted page, storage adapters, token broker, extension, order of work |
| [launch-plan.md](launch-plan.md) | What is left before launch, phase by phase, and who does it |
| [chrome-web-store.md](chrome-web-store.md) | The extension's store listing: texts, permission justifications, privacy answers, how to publish |
| [dropbox-spec.md](dropbox-spec.md) | Guide: creating the Dropbox app, its keys, and how the page, the token broker and Dropbox talk |
| [google-drive-spec.md](google-drive-spec.md) | Guide: the Google Cloud project and OAuth client, their keys, and the Drive flows |
| [onedrive-spec.md](onedrive-spec.md) | Guide: the Microsoft Entra app registration, its keys, and the OneDrive flows |
| [editions-spec.md](editions-spec.md), [extension-cloud-spec.md](extension-cloud-spec.md), [local-server-spec.md](local-server-spec.md) | Earlier proposals (Go server, extension-only), superseded |
| [spec.md](spec.md) | The web UI, data model, bookmarklet and Chrome extension as built for the GitHub version |

## Layout

- `docs/` — the web UI: plain HTML, CSS and vanilla JS modules, no build step.
- `site/` — the public site, `traktrak.link`: landing page, help, privacy policy, terms, logos. Deployed apart from the app.
- `functions/auth/` — the token broker (a Cloudflare Pages Function).
- `extension/` — Chrome extension (Manifest V3): saves pages and tab groups through the hosted page, with no storage code of its own. `extension/shared/` holds copies of shared files from `docs/`.
- `tests/` — unit tests for the shared modules.
- `scripts/sync-shared.sh` — copies the shared files into `extension/shared/` and `site/`.
- `scripts/screenshots.mjs` — makes the store screenshots (`store/`) and the pictures of the landing page (`site/img/`).
- `scripts/pack-extension.sh` — builds the Chrome Web Store zip in `dist/` ([chrome-web-store.md](chrome-web-store.md)).

## Develop

- Test: `node --test tests/*.test.mjs`
- Run the page and the token broker together: `node scripts/dev.mjs`, then open http://localhost:8788 (use `localhost`, not `127.0.0.1`). Copy `.dev.vars.example` to `.dev.vars` and fill it in for the providers you want to try; §4–5 of [dropbox-spec.md](dropbox-spec.md), [google-drive-spec.md](google-drive-spec.md) and [onedrive-spec.md](onedrive-spec.md) explain where each value comes from. A provider without keys shows "not set up on this server" when chosen. The broker is loaded when the server starts: restart it after editing `functions/`.
- Public site: after editing a page of `site/`, edit its Spanish version in `site/es/` too; `tests/headers.test.mjs` compares their sections and links, not the wording.
- Languages (English and Spanish): the English text in the code is the key, `tr('Saved.')`, and `docs/es.js` has the translations; `tests/i18n.test.mjs` fails if one is missing. For another language, add a dictionary like `es.js`, list it in `docs/locale.js`, add it to the broker (`functions/auth/`) and add `extension/_locales/<code>/`, listed in `extension/language.js`. Add the public site in that language too, with the same file names in `site/<code>/` (the app links to `traktrak.link/<code>/help`) and its pictures with `node scripts/screenshots.mjs`. The category `Inbox` is translated only on screen (`categoryLabel`), never in the file.
- Deploy: Cloudflare Pages with `wrangler.toml` (static `docs/`, broker in `functions/`); set the same variables as encrypted environment variables.
- Run the public site: `node scripts/dev.mjs 8789 site`, then open http://localhost:8789.
- Response headers are in `docs/_headers` and `site/_headers`; the dev server sends them too. The broker sends its own.
- Deploy the public site: a second Cloudflare Pages project on this repository with root directory `site`, no build command and build output directory `.`.
- After editing `docs/core.js`, `i18n.js`, `base.css`, `fonts.css` or the fonts, run `scripts/sync-shared.sh`.
- Extension: load `extension/` unpacked in `chrome://extensions` (Developer mode). An unpacked copy opens the dev server (`http://localhost:8788`) instead of `app.traktrak.link`.

## Licence

[FSL-1.1-ALv2](LICENSE) (Functional Source License): the source is available for any use except a competing product, and each version becomes Apache 2.0 two years after its release. The fonts in `docs/fonts/` and `site/fonts/` have their own licence, the SIL Open Font License, beside them.
