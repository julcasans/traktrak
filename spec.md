# Pages to Read Later — Specification

A personal, self-built reading-list directory. It replaces the pile of open Chrome tabs and tab groups with one web page of saved links, organized by category and tags. The page can be opened from any browser and links can be added from any browser.

Status: implemented; not yet deployed.

---

## 1. Goals

- Save pages to read later from **any browser** (Chrome, Safari, Firefox) on this Mac.
- Read them from a single **directory page**, organized by **category** and **tags**.
- Keep the list **private**, yet reachable online.
- Clear the existing tab chaos: **bulk-import open Chrome tabs**, with tab-group names as categories.
- Own the data: a plain JSON file in your own GitHub repo, with git history.

## 2. Non-goals (for now)

- Phone-specific UI or apps. The site works in a phone browser, but it isn't designed for one.
- Safari or Firefox extensions. Those browsers use the bookmarklet.
- Multi-user support, sharing, OAuth, or a backend server.
- Fetching or archiving page content (offline copies, read-mode text).

---

## 3. Architecture

```
pages-to-read-later/            (private GitHub repo, GitHub Pro account)
├── docs/                       Directory app. The ONLY folder GitHub Pages serves.
│   ├── index.html              Directory page (main + archive views, editing, admin)
│   ├── add.html                Add form, opened as a popup by the bookmarklet
│   ├── *.css / *.js            Vanilla JS modules, incl. a shared GitHub-storage module
│   └── bookmarklet             Install instructions + the bookmarklet link
├── data/
│   └── links.json              All data. NOT published by Pages.
├── extension/                  Chrome extension (Manifest V3, loaded unpacked)
└── spec.md
```

### 3.1 Hosting and privacy

- **GitHub Pages serves only `/docs`.** Pages sites are public even when the repo is private; access control for Pages exists only on GitHub Enterprise Cloud, not Pro. So the published site contains **application code only, never link data**.
- `data/links.json` lives outside `/docs`, so Pages never publishes it. The app reads and writes it through the **GitHub REST API (Contents endpoint)**, authenticated with the user's token.
- Without a token, the public URL shows an empty app that asks for a token.

### 3.2 Tech stack

- Plain HTML, CSS and vanilla JavaScript.
- **No framework, no build step, no dependencies.** Edit a file, push, and it's live.

### 3.3 Authentication

- A GitHub **fine-grained personal access token**, scoped to **this one repository** only, with **Contents: read and write** permission and nothing else.
- **Site:** pasted once per browser and stored in that origin's `localStorage`.
- **Extension:** keeps its own copy in `chrome.storage.local`.
- Accepted risk: script running on the page could read the token. Its scope limits the damage to this one repo, and this is a single-user tool.

---

## 4. Data model

One file: `data/links.json`.

```json
{
  "version": 1,
  "categories": ["Inbox", "Web Dev", "AI"],
  "links": [
    {
      "id": "k3j9x2…",
      "url": "https://example.com/article",
      "title": "Example article",
      "category": "Web Dev",
      "tags": ["css", "layout"],
      "note": "Optional free text",
      "addedAt": "2026-11-27T10:15:00Z",
      "archivedAt": null
    }
  ]
}
```

Rules:

- **Exactly one category** per link. **Any number of tags**, free-form.
- `categories` is an explicit list, so a category can exist with no links. Every link's category must be in it.
- `Inbox` always exists. It's the default for tabs that weren't in a group.
- `archivedAt` is `null` for active links, or an ISO date once archived.
- **URL normalization** before saving and comparing: strip tracking parameters (`utm_*`, plus other common trackers such as `fbclid` and `gclid`) and the trailing fragment where safe.
- `id` is a random, stable string generated on creation.

### 4.1 Write protocol

Every change, from the site, the bookmarklet popup or the extension, follows the same steps:

1. GET the current `links.json` and its `sha`.
2. Apply the change to the fresh copy.
3. PUT it back with that `sha`, as **one commit per change** with a descriptive message (e.g. `add: Example article`, `archive: …`, `rename category: X → Y`).
4. On a `409`/`422` sha conflict (another browser saved in between), go back to step 1 and retry automatically a few times.

Git history doubles as an audit log and undo mechanism.

---

## 5. Directory page (`docs/index.html`)

### 5.1 Main view

- Shows **active links only** (`archivedAt == null`).
- Shows **one category at a time**, newest first. A category list with counts sits beside the links on wide screens and becomes a picker on narrow ones. The open category is in the URL (`#c=Name`, `#archive&c=Name`) and the last one is remembered.
- **Browse by tag:** a Categories / Tags switch shows every tag at once, with counts. Select any number of them; the links appear in one list, newest first, from every category, and each names its category. A second switch picks links with **any** selected tag (default) or **all** of them; with "all", counts show what adding a tag would leave and tags that would leave nothing are disabled. The selection is in the URL (`#t=a&t=b&all`).
- **Search** across title, URL, note and tags. It covers every category, with results grouped by category, and can be narrowed to one.
- **Tag filters** (combinable) narrow the open category; "All results" widens them to every category. Only tags that would narrow the view are offered.
- Links open in a new tab.
- **Motion** (View Transitions): a category's colour grows from the list into its heading, and removing a card closes the gap. Without browser support, or with reduced motion, changes are instant.
- Every change reports in a message that stays in view. Archive and Unarchive offer **Undo**; several in a row can be undone together, and ⌘Z / Ctrl+Z steps back one saved change. Undo lasts for the page session and never overwrites a newer edit. A category emptied this way stays on screen. Changes made in quick succession are saved one after another.

### 5.2 Archive view

- A separate section listing archived links. They never appear in the main view.
- Has the same search and filters.
- **Unarchive** puts a link back in the main view.

### 5.3 Link actions

- **Edit:** title, category, tags, note.
- **Archive / Unarchive:** you decide when.
- **Delete:** permanent, after confirmation. Recoverable only through git history.

### 5.4 Category and tag management

- **Rename** a category or tag.
- **Merge** one category or tag into another.
- Rename, merge and delete first say what will change and ask for confirmation, then offer **Undo**.
- Every affected link is updated in **one commit**. This matters because imported tab-group names will be messy.
- Create and delete categories. A category can only be deleted once it's empty; otherwise its links are moved to another category first.

### 5.5 Settings

- Enter or replace the token, with a connection test.
- Repo owner and name (defaults to this repo).

---

## 6. Add form (shared behavior)

Used by the bookmarklet popup (`docs/add.html`) and the extension popup.

- **URL** and **Title**: prefilled from the current page, editable.
- **Category:** a dropdown of existing categories plus **"+ New category"**.
- **Tags:** a text input that suggests existing tags as you type, accepts new ones, and shows them as removable chips.
- **Note:** optional.
- **Duplicate detection:** if the normalized URL already exists (active or archived), show "Already saved in *Category*" and offer to **update** its category, tags and note instead of creating a second entry.
- Save commits through the write protocol (§4.1). After a successful save the popup shows confirmation and closes.

---

## 7. Bookmarklet (all browsers)

- One bookmarklet, installed from a page in `docs/`, that works in Chrome, Safari and Firefox.
- When clicked on any page, it opens `docs/add.html` in a small **popup window**, passing the current URL and title as query parameters.
- The popup runs on the site's own origin, so it uses the token stored there. It has full category and tag selection (§6).
- Constraint: the bookmarklet sends nothing except URL and title to the user's own Pages site.

---

## 8. Chrome extension (`extension/`)

Manifest V3, loaded unpacked. No build step, no dependencies. It **replaces any need for AppleScript or one-off scripts**.

### 8.1 Everyday adding

- **Toolbar popup:** saves the current tab using the add form (§6).
- **Context menu:** "Save to reading list" on a page or link. It opens the same form, prefilled.

### 8.2 Bulk import

- **"Save this group":** saves every tab in the current tab group, with the group's name as the category (created if missing).
- **"Save all tabs":** saves every tab across all windows. Each group's tabs go to the category named after the group; **ungrouped tabs go to `Inbox`**.
- Optional extra tags can be applied to the whole batch.
- **Duplicates are skipped silently.** A summary reports how many were saved and how many skipped.
- A whole batch is written in **one commit**.
- **Closing tabs:** after the commit succeeds, the extension asks once **"Close saved tabs?"** (default: yes). It never closes anything before a successful commit, so a failure never loses tabs.

### 8.3 Permissions (expected)

`tabs`, `tabGroups`, `contextMenus`, `storage`, plus host permission for `https://api.github.com/*`.

---

## 9. Decision log

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | Build our own instead of using Raindrop, Linkding, etc. | Full control over the shape, data you own, no subscription. |
| D2 | List is **private**, hosted on GitHub (Pro account). | Personal reading list. |
| D3 | Pages serves `/docs` (code only); data in `data/links.json` read through the API with a token. | Pages sites are public even from private repos on Pro, so the data must never be in the published folder. |
| D4 | Fine-grained token, one repo, Contents read/write, stored per browser. | No backend needed; single user; limited blast radius. |
| D5 | Plain HTML/CSS/vanilla JS, no framework, no build step, no dependencies. | Small app; minimal maintenance. |
| D6 | One category per link, many free-form tags, plus title, URL, date and note. | Simple primary organization with flexible cross-cutting tags. |
| D7 | Archive and delete are separate manual actions; archived links are hidden from the main view. | You decide when something is done or gone. |
| D8 | Bookmarklet for adding from any browser, with full category and tag selection. | The only mechanism that works the same in Chrome, Safari and Firefox. |
| D9 | Chrome extension does everyday adding **and** bulk import, writing straight to the repo. | Only an extension can read tab groups; avoids AppleScript and merge scripts. |
| D10 | Tab-group name becomes the category; ungrouped tabs go to Inbox. | Keeps the organization you already made with groups. |
| D11 | Duplicate URLs (normalized) prompt an update in the add form and are skipped in bulk import. | One entry per page. |
| D12 | Offer to close tabs only after a successful save. | The point is clearing tabs; a failure must not lose them. |
| D13 | Rename and merge for categories and tags. | Imported group names will need cleanup. |
| D14 | Single `links.json`, one commit per change, re-read and retry on conflict. | Simple; git history gives undo; handles several browsers writing. |
| D15 | Phone: no specific work; the web page works in a phone browser. | Desktop first. |
| D16 | Repo `pages-to-read-later`, using this folder as the local checkout. | — |

---

## 10. Open items for implementation

- Exact list of tracking parameters to strip during URL normalization.
- Visual design of the directory page.
- How many times to retry on a sha conflict before giving up and showing an error.
