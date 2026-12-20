# TrakTrak extension — Chrome Web Store listing

Status: prepared 2026-12-14 (`user-storage-spec.md` §15 step 4), updated 2026-12-20 for version 2.1.0. Everything the Developer Dashboard asks for, ready to paste. Publishing itself is done by hand: it needs our developer account, and the privacy policy online (`site/privacy.html`).

## 1. Before the first upload

1. **Developer account:** register at https://chrome.google.com/webstore/devconsole with the Google account that will own the listing ($5 once). Use the same account, or a group publisher, as the Google Cloud project of `google-drive-spec.md`, so one team owns both.
2. **Verify the publisher email** and, under Account, add `traktrak.link` as a verified site (the same Search Console verification Google's brand verification uses).
3. **Privacy policy online** at `https://traktrak.link/privacy` (§15 step 5). The form cannot be submitted without its URL.
4. **The page live** at `https://app.traktrak.link`, including `import.html` and the version of `add.html` that takes pages from the extension (2.1.0 needs it: push `main` before uploading). The extension opens it; reviewers try it.
5. **Package:** set `version` in `extension/manifest.json` (every upload needs a higher one), then run `scripts/pack-extension.sh`. Upload `dist/traktrak-extension-<version>.zip`. The script removes the local dev server (`http://localhost:8788`) from `externally_connectable`; never upload a zip of `extension/` made by hand.

## 2. Store listing tab

| Field | Value |
|---|---|
| Name (from the manifest) | TrakTrak: save pages and tab groups |
| Summary (from the manifest, ≤ 132 characters) | Save a page, a tab group or all open tabs to your TrakTrak reading list, kept in your own Google Drive, OneDrive or Dropbox. |
| Category | Productivity → Tools (or Workflow & Planning) |
| Language | English |
| Homepage URL | https://traktrak.link |
| Support URL | https://traktrak.link/help |

**Description:**

> Save the page you are on, or all those open tabs, to a reading list that is yours.
>
> TrakTrak keeps your reading list as one plain file in your own Google Drive, OneDrive or Dropbox. We never see it.
>
> One page:
>
> • Click the button, use the keyboard shortcut, or right-click the page. Pick a category, add tags and a note, and save.
> • Right-click a link to save it without opening it.
> • Select some text and right-click: the page is saved with that text as its note.
> • If the page is already in your list, TrakTrak says so and lets you update it.
>
> Many tabs:
>
> • Save selected tabs: the ones you picked with Ctrl or ⌘ and a click.
> • Save this group: every tab of the current group goes to your list, in a category named like the group.
> • Save all tabs: every tab in every window, each in the category of its group (Inbox if it has none).
> • Add tags to the whole batch before saving.
> • Pages you already saved are skipped, not duplicated.
> • Only after your list is saved does TrakTrak offer to close the tabs. If anything fails, your tabs stay open.
>
> The extension stores no list and no passwords. It hands the page or the tabs to TrakTrak (app.traktrak.link) inside your browser, which saves them to your storage.
>
> No ads and no tracking. Your data stays yours: download the file, back it up or delete it from your own storage at any time.

**Images** (screenshots made from the real pages by `node scripts/screenshots.mjs`, with sample data; run it again if the look changes):

| Asset | Size | What |
|---|---|---|
| Store icon | 128 × 128 PNG | `extension/icons/128.png` |
| Screenshots (1 required, up to 5) | 1280 × 800 | 1. `store/1-popup.png`: the popup, with Save this page and the buttons for several tabs, over a window with a tab group (the window is drawn). 2. `store/2-choose-tags.png`: the tabs and a tag. 3. `store/3-close-tabs.png`: "Close saved tabs?" after saving. 4. `store/4-reading-list.png`: the list with the saved group as a category |
| Small promo tile (optional) | 440 × 280 | The icon and "Save pages and tab groups to your own storage" |

## 3. Privacy practices tab

**Single purpose:**

> Save web pages, open tabs and tab groups to the user's TrakTrak reading list, which is stored in the user's own cloud storage.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `tabs` | Reads the address and title of the page or tabs the user chooses to save, closes saved tabs afterwards if the user asks, and finds the tab that already shows the reading list. Only when the user opens the popup, or uses the shortcut or the right-click menu. |
| `tabGroups` | Reads the names of tab groups, so each saved tab goes to a category named like its group. |
| `contextMenus` | Adds the right-click entries that save the page, a link, or the page with the selected text as its note. |
| `storage` | Keeps the page or the batch of tabs in session storage between the click and the moment the TrakTrak page asks for it (at most an hour; cleared when the browser closes). |
| Remote code | No. All code is in the package. |

`externally_connectable` (not a permission, but reviewers see it): only `https://app.traktrak.link/*` may message the extension, to fetch a batch the user started and to close its saved tabs.

**Data usage** (the form's checkboxes):

- Collected: **Web history** (the addresses and titles of the pages and tabs the user chooses to save) and **Website content** (the text the user selected, only when they choose *Save page with this text as its note*). Nothing else: no personal identity, health, financial, authentication, location, communication or activity data.
- Certify all three: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used to determine creditworthiness or for lending.
- Explanation, if asked: the pages and tabs go from the extension to the TrakTrak page in the same browser, which writes them to the user's own Google Drive, OneDrive or Dropbox. They never reach a server of ours.

**Privacy policy URL:** https://traktrak.link/privacy

## 4. Distribution tab

- Visibility: **Public** (or **Unlisted** for a first round with testers).
- Regions: all.
- Pricing: free.

## 5. After publishing

- The listing's extension ID is fixed from the first upload. Nothing in the page depends on it: the extension passes its ID in the address it opens (`add.html?ext=…`, `import.html?ext=…`).
- Updates: raise `version`, run `scripts/pack-extension.sh`, upload in the Package tab. Reviews usually take from a few hours to a few days; a new permission that shows a warning disables the extension for current users until they accept it, so add permissions only when needed.
- Edge Add-ons can take the same zip later; Edge users can already install from the Chrome Web Store.
