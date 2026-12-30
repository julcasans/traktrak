# TrakTrak

A reading list you own ([traktrak.link](https://traktrak.link)): a web page we host, with your list kept as one file in your own Google Drive, OneDrive or Dropbox.

Status: the app, the token broker, the three storage adapters, the extension and the public site are built; not launched yet. What is left is in [launch-plan.md](launch-plan.md).

## Where this comes from

This project starts from the code of a personal, GitHub-hosted version of the app, which stores the list in a GitHub repository through a personal access token. TrakTrak keeps it in the user's own cloud storage instead.

| Document | What it covers |
|---|---|
| [launch-plan.md](launch-plan.md) | What is left before launch, phase by phase, and who does it |
| [chrome-web-store.md](chrome-web-store.md) | The extension's store listing: texts, permission justifications, privacy answers, how to publish |
| [spec.md](spec.md) | The web UI, data model, bookmarklet and Chrome extension as built for the GitHub version |

The code and some documents mention other `*-spec.md` files: they are private design notes, not in this repository.

## Layout

- `docs/` — the web UI: plain HTML, CSS and vanilla JS modules, no build step.
- `site/` — the public site, `traktrak.link`: landing page, help, privacy policy, terms, logos. Deployed apart from the app.
- `functions/auth/` — the token broker (a Cloudflare Pages Function).
- `docs/storage.js` — sets up the npm package [`ownfile`](https://github.com/julcasans/ownfile), which does the connection, the sync and the broker. `npm install` puts its browser part in `docs/ownfile/` (`scripts/copy-ownfile.mjs`), outside git: there is no bundler.
- `extension/` — Chrome extension (Manifest V3): saves pages and tab groups through the hosted page, with no storage code of its own. `extension/shared/` holds copies of shared files from `docs/`.
- `tests/` — unit tests for the shared modules.
- `scripts/sync-shared.sh` — copies the shared files into `extension/shared/` and `site/`.
- `scripts/screenshots.mjs` — makes the store screenshots (`store/`) and the pictures of the landing page (`site/img/`).
- `scripts/pack-extension.sh` — builds the Chrome Web Store zip in `dist/` ([chrome-web-store.md](chrome-web-store.md)).

## Develop

- First: `npm install`. Later, `npm update ownfile` brings its new versions.
- To try a change to `ownfile` before publishing it: `npm install --no-save ../ownfile`, then `npm install` to go back.
- Test: `npm test`
- Run the page and the token broker together: `node scripts/dev.mjs`, then open http://localhost:8788 (use `localhost`, not `127.0.0.1`). Copy `.dev.vars.example` to `.dev.vars` and fill it in for the providers you want to try; its comments say what each value is. A provider without keys shows "not set up on this server" when chosen. The broker is loaded when the server starts: restart it after editing `functions/`.
- Public site: after editing a page of `site/`, edit its Spanish version in `site/es/` too; `tests/headers.test.mjs` compares their sections and links, not the wording.
- Languages (English and Spanish): the English text in the code is the key, `tr('Saved.')`, and `docs/es.js` has the translations; `tests/i18n.test.mjs` fails if one is missing. For another language, add a dictionary like `es.js`, list it in `docs/locale.js`, add it to the package `ownfile` (its messages) and to the broker (`messages` in `functions/auth/`) and add `extension/_locales/<code>/`, listed in `extension/language.js`. Add the public site in that language too, with the same file names in `site/<code>/` (the app links to `traktrak.link/<code>/help`) and its pictures with `node scripts/screenshots.mjs`. The category `Inbox` is translated only on screen (`categoryLabel`), never in the file.
- Deploy: Cloudflare Pages with `wrangler.toml` (static `docs/`, broker in `functions/`) and the build command `if [ -f package.json ]; then npm ci; fi`, which installs `ownfile`; set the same variables as encrypted environment variables.
- Run the public site: `node scripts/dev.mjs 8789 site`, then open http://localhost:8789.
- Response headers are in `docs/_headers` and `site/_headers`; the dev server sends them too. The broker sends its own.
- Deploy the public site: a second Cloudflare Pages project on this repository with root directory `site`, no build command and build output directory `.`.
- After editing `docs/core.js`, `i18n.js`, `base.css`, `fonts.css` or the fonts, run `scripts/sync-shared.sh`.
- Extension: load `extension/` unpacked in `chrome://extensions` (Developer mode). An unpacked copy opens the dev server (`http://localhost:8788`) instead of `app.traktrak.link`.

## Licence

[FSL-1.1-ALv2](LICENSE) (Functional Source License): the source is available for any use except a competing product, and each version becomes Apache 2.0 two years after its release. The package `ownfile` is MIT, and the fonts in `docs/fonts/` and `site/fonts/` are under the SIL Open Font License; each licence is beside its files.
