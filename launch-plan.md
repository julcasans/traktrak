# TrakTrak — launch plan (`user-storage-spec.md` §15 step 5)

Status: plan, 2026-12-14. Phases A, B and C done, and D1, by 2026-12-20; D2 is submitted; D4 published 2026-12-21. Next: D3 and the public launch. Written in English to match the other documents.

This is the working plan for step 5 (Launch) of `user-storage-spec.md` §15. It is meant to be picked up in a new session: read it, then `user-storage-spec.md`, then start with the first open task. Each task says who does it: **Claude** (code and text in this repository) or **owner** (dashboards, accounts, DNS: things only the owner can do).

## 1. Where things stand

| Item | State |
|---|---|
| §15 steps 1–4 (spike, broker, three adapters, outbox, extension rework) | Code done; `node --test tests/*.test.mjs` passes (83 tests) |
| Google, Microsoft and Dropbox app registrations | **Done by the owner.** Google: done (D1). Dropbox: production status requested, in development mode until it is reviewed (D2). Microsoft: branding and publisher domain pending (D3) |
| Real use against the real providers (add, conflicts, renewal, disconnect, extension) | Tested by the owner, locally (phase B) and in production (C6), by 2026-12-20 |
| Domain `traktrak.link` | Bought through Netlify on 2026-12-13; in the owner's Name.com account, with Cloudflare's nameservers, since 2026-12-19. Verified with Google (D1); not yet with Microsoft (publisher domain, D3) |
| Chrome Web Store developer account | Exists (the owner has published extensions before) |
| Privacy policy, terms, landing page, donations link, security headers | Written (phase A); the owner approved privacy and terms on 2026-12-15 |
| Hosting | App live on `https://app.traktrak.link` since 2026-12-16; public site on `https://traktrak.link` since 2026-12-20 |

## 2. Decisions

| # | Decision | Notes |
|---|---|---|
| L1 | **TrakTrak lives in its own repository**, `julcasans/traktrak`, since 2026-12-15. Public since 2026-12-19, recreated that day with a clean history (the previous one is the private `traktrak-old`). Its `main` is the former `editions` branch of `pages-to-read-later`, with its history. | Work happens here; the old repository keeps the personal GitHub version and its list. Connect the Pages projects to this repository. |
| L2 | **Landing in its own folder `site/`** in this same repository, deployed as a second Cloudflare Pages project on `traktrak.link` (apex). `docs/` stays the app on `app.traktrak.link`. | Not a separate repo. Keeps the public site and the app apart. |
| L3 | **Donations: Ko-fi**, `https://ko-fi.com/julcasans`. | 0% platform fee on one-off donations (only Stripe/PayPal fees); donors need no account; one-off and monthly. GitHub Sponsors needs donors to have a GitHub account, a poor fit for Drive/Dropbox users. Check current fees before committing. Placement: footer and Settings, no pop-ups. |
| L4 | **Public contact `privacy@traktrak.link`** (and `support@`), forwarded to the owner's personal Gmail by Cloudflare Email Routing (free; needs Cloudflare nameservers, which the apex needs anyway). | Keeps the personal address off the public pages. Google's consent screen "user support email" must still be the owner's Google account. Do not write the personal address into this repository. |
| L5 | **Licence: FSL-1.1-ALv2** (Functional Source License, confirmed by the owner 2026-12-15). | Source public so anyone can audit privacy; any use allowed except a competing product; each version becomes Apache-2.0 two years after release. Alternative if competing use must never become possible: PolyForm Shield. Not OSI "open source": say "source available" or "Fair Source", not "open source", on the site. |

## 3. Phase A — code and text (Claude)

No dependency on the owner except the Ko-fi URL (use a placeholder until given).

- [x] **A1. `site/`** — static, same stack and look as `docs/` (plain HTML/CSS, reuse `base.css` and fonts; no build step):
  - `index.html`: what TrakTrak is, the promise ("your reading list, in your own Drive, OneDrive or Dropbox"), the three providers, bookmarklet and extension, link to `https://app.traktrak.link`, links to privacy, terms, source code, donations. Google brand verification needs a home page that describes the app and links to the privacy policy, reachable without sign-in.
  - `privacy.html` (served at `/privacy`): what we receive (OAuth codes and tokens in transit only; never the list), what the broker stores (nothing; encrypted `HttpOnly` cookie in the user's browser), logs (provider, status, timing), sub-processor (Cloudflare), the scopes and why, how to disconnect and revoke, contact `privacy@traktrak.link`. Must include Google's required statement that the use of data from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. Must match the answers in `chrome-web-store.md` §3. It is a draft for the owner, not legal advice.
  - `terms.html` (`/terms`): short; Microsoft's branding form asks for it.
  - Logo PNG 120×120 (Google), plus sizes Dropbox and Microsoft ask for, from `extension/icons/icon.svg`.
  - `.well-known/microsoft-identity-association.json` with the app's client ID (`onedrive-spec.md` §4.5; owner gives the ID, or Claude reads it from the Entra registration page text the owner pastes).
  - `wrangler.toml` (or deploy notes) for the second Pages project, and `_headers` for it.
  - Check that Cloudflare Pages serves `/privacy` for `privacy.html` (it does by default) and that the URLs in `chrome-web-store.md`, `google-drive-spec.md`, `dropbox-spec.md` and `onedrive-spec.md` match.
- [x] **A2. `docs/_headers`** — move the policy that a `<meta>` cannot express into headers: `Content-Security-Policy` with `frame-ancestors 'none'` (the meta tags cannot set it, so the app can be framed today), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` (or `strict-origin`), `Permissions-Policy`. Keep the existing per-page `connect-src`. Make `scripts/dev.mjs` send the same headers, so local testing sees them.
- [x] **A3. Donations link** — footer of `docs/index.html` (next to Help) and the Settings panel (`mountSettings` in `docs/ui.js`), plus the landing. Placeholder `https://ko-fi.com/<to-be-set>` until the owner gives the URL; one constant, easy to change.
- [x] **A4. Licence** — `LICENSE` with the FSL-1.1-ALv2 text (licensor and year filled in), a Licence section in `README.md`, the licence on the landing. Settle `user-storage-spec.md` §12.3.
- [x] **A5. Documents** —
  - `README.md`: status from "planning" to the current state; link to this plan and `site/`.
  - `user-storage-spec.md`: §8 (Ko-fi), §12.3 (licence), §15 step 5 (point to this plan), §15 steps 2–4 once phase B confirms them.
  - Head of `editions-spec.md`, `extension-cloud-spec.md`, `local-server-spec.md`: one line "Superseded by `user-storage-spec.md`" (§14 asks for it).
  - Checklists in §9 of the three provider guides: tick what the owner already did.
- [x] **A6. Chrome Web Store screenshots** — 1280×800, from the dev server with the in-page fakes (popup, `import.html` with a batch, the list). Save under `store/` or `dist/`, and list them in `chrome-web-store.md`.
- [x] **A7.** Run the tests; commit.

## 4. Phase B — real use, locally (owner tests, Claude fixes)

Needs `.dev.vars` filled in (already done for sign-in) and `node scripts/dev.mjs` on `http://localhost:8788`.

For **each** provider (Google Drive, OneDrive personal, Dropbox):

- [x] Connect; the file appears in the provider's UI where §3.2 says (`My Drive/TrakTrak/links.json`, `Apps/TrakTrak/links.json`).
- [x] Add, edit, tag, archive, delete, undo. Reload: the changes are there.
- [x] Bookmarklet (`bookmarklet.html`) in Chrome, Safari and Firefox: popup saves without asking to connect again.
- [x] Two browsers on the same account: change in both at once; nothing lost (conditional write plus the write log, §3.2.1).
- [x] Leave the page open more than an hour, then save: the token renews with no popup (§4.3).
- [x] Close the browser, reopen the next day: the list loads with no click (P4).
- [x] Export, Import (also the old GitHub `data/links.json`).
- [x] Disconnect: the grant is revoked at the provider where possible; reconnecting works.
- [x] Rerun `spike/` with our own clients and narrow scopes (`drive.file`, `Files.ReadWrite.AppFolder`, Dropbox app folder): passed on 2026-12-16 (`user-storage-spec.md` §12). A OneDrive work or school account is still not tested (optional, `onedrive-spec.md`).

Extension:

- [x] Load `extension/` unpacked; with a real provider, save a tab group and all tabs; tags; "Close saved tabs?" closes only the saved ones.

Claude fixes what fails, with a test where it can, and logs broker errors as `4521794` started.

## 5. Phase C — infrastructure and production (owner, Claude guides)

- [x] **C1. Nameservers** of `traktrak.link` to Cloudflare (needed for the apex on Pages and for Email Routing). Done 2026-12-19: Netlify support moved the domain to the owner's Name.com account, where the nameservers were changed. `app` is a CNAME in Cloudflare DNS. The old Netlify DNS zone can be deleted once the change has settled.
- [x] **C2. Email Routing**: `privacy@` and `support@` → owner's Gmail. Done 2026-12-20, tested by the owner.
- [x] **C3. Pages project for the app** (`docs/` + `functions/`), custom domain `app.traktrak.link`; encrypted variables: a **new** `COOKIE_KEY` (not the local one) and the three providers' IDs and secrets (`dropbox-spec.md` §5.2, `google-drive-spec.md` §5, `onedrive-spec.md` §5). Production redirect URIs are already listed in `.dev.vars.example`; check they are registered with each provider. Live since 2026-12-16 (Pages project `traktrak`, CNAME `app` in Netlify DNS).
- [x] **C4.** ~~Make the repository public first (§8)~~ (2026-12-19). **Pages project for `site/`** (`traktrak-site`; root directory `site`, no build command, output directory `.`; `site/wrangler.toml` is required, or Cloudflare reads the app's), custom domain `traktrak.link` (and `www` redirect). Live since 2026-12-20. Keep Cloudflare's Email Address Obfuscation off: it injects a script that our policy blocks, and the contact addresses show as "[email protected]". "Always Use HTTPS" must stay on, or `http://www` answers 522.
- [x] **C5.** Deploy from this repository (decision L1): every push to `main` publishes the app.
- [x] **C6.** Repeat phase B's checklist on `https://app.traktrak.link`, in Chrome, Safari and Firefox (first-party cookie on the same origin, §3.1). Check the response headers of A2, and that Pages keeps the query when it redirects `import.html?…` and `add.html?…` to the address without `.html` (the extension and the bookmarklet depend on it). Headers, redirects with their query, and the start of each sign-in checked on 2026-12-16; the rest done by the owner by 2026-12-20.

## 6. Phase D — provider reviews and store (owner)

Reviews take days: start each as soon as C4 (the public privacy page) is live. They can run in parallel.

- [x] **D1. Google** (`google-drive-spec.md` §4.2, §4.5): verify `traktrak.link` in Search Console (DNS TXT record); Branding: logo, home page `https://traktrak.link`, privacy `https://traktrak.link/privacy`, authorised domain; **Publish app**; submit brand verification. With only `drive.file` there is no security assessment. Done 2026-12-20. The console's "Project contacts" warning (no reachable owners or editors) stayed although the project has two direct owners; it looks like a fault in Google's panel, so do not add more roles for it.
- [x] **D2. Dropbox** (`dropbox-spec.md` §4.4–4.5): branding (icon, website, privacy URL); **Apply for production**. Development mode allows 50 linked accounts before production is required (then two weeks). Submitted 2026-12-20, with additional users enabled; status "Awaiting review pending app eligibility". Dropbox normally reviews only once 50 accounts are linked, so this stays open until then: watch the *Development users* count in the App Console and the owner's mail. Do not click *Unlink all users*: it disconnects everyone.
- [x] **D3. Microsoft** (`onedrive-spec.md` §4.5–4.6): branding (logo, home page, terms, privacy); publisher domain `traktrak.link` through the `.well-known` file of A1. Publisher verification (for work and school accounts) needs a Microsoft AI Cloud Partner Program (MPN) ID and an Entra tenant; a personal Microsoft account is not enough. Optional for launch if work accounts can wait.
- [x] **D4. Chrome Web Store** (`chrome-web-store.md`): bump `version` in `extension/manifest.json`; `scripts/pack-extension.sh`; upload with the listing texts, privacy answers, privacy URL and the screenshots of A6; add `traktrak.link` as a verified site in the developer account if asked. Once it is published, put the store link on the landing page in place of "on its way to the Chrome Web Store". Published 2026-12-21 as version 2.1.0: `https://chromewebstore.google.com/detail/fbpgpocmfbcgmhkcpecannmoafapehdj`, linked from both landing pages.

## 7. Launch

- **Soft launch** is possible now (C6 passed 2026-12-20), before D finishes: Dropbox development mode allows up to 50 linked accounts.
- **Public launch** once D1 is done (2026-12-20), D2 is submitted (2026-12-20) and D4 is published (2026-12-21): all three met, so it can go ahead. It does not wait for Dropbox's approval, which normally comes only after 50 linked accounts. D3 can follow.
- After launch: watch broker logs (Cloudflare) for sign-in and renewal failures in the first days, and the number of linked Dropbox accounts: at 50, approval is needed within two weeks or new users cannot connect.

## 8. Open, for the owner

- ~~Confirm L3~~ Ko-fi page: `https://ko-fi.com/julcasans` (2026-12-15), in `docs/ui.js` and `site/*.html`. Check that it takes donations before launch.
- ~~Confirm L5~~ Confirmed 2026-12-15: FSL-1.1-ALv2, licensor "Julio E. Castillo Anselmi".
- ~~Read `site/privacy.html` and `site/terms.html`~~ Approved 2026-12-15.
- ~~Make the repository public before C4~~ Public since 2026-12-19: the site, the privacy policy, the terms and the app's footer link to it.
- ~~Give the Application (client) ID~~ Given 2026-12-15; the file is in `site/.well-known/`.
- ~~Rename the app heading and title~~ Done 2026-12-15: both say "TrakTrak".
