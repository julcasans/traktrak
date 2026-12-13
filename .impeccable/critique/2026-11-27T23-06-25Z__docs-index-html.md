---
target: docs/index.html
total_score: 21
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/Volumes/Crucial X9/Developer/web-works/pages-to-read-later/docs/index.html"
target_fingerprint: "sha256:9f29fa365a9fed9702462c46f3a0ec093c484296f00185b3f9dd6801abf2280f"
target_path: /Volumes/Crucial X9/Developer/web-works/pages-to-read-later/docs/index.html
timestamp: 2026-11-27T23-06-25Z
slug: docs-index-html
closed: true
---
Method: dual-agent (A: aa0312ea12079b31a · B: a3b1cba196f7597db)

# Critique: docs/index.html (Operate)

## Heuristics: 21/40 (Acceptable, low end)
1 Status 1: "Saved." and errors appear off-screen (~40,000px above after archiving deep).
2 Real world 3: imported titles and "git history" leak implementation.
3 Control 2: no Undo for Archive, no clear filters, filters not in URL.
4 Consistency 3: categories and tags duplicate; two different filter controls.
5 Error prevention 2: Merge has no preview or confirm.
6 Recognition 2: no current-category cue; identical titles.
7 Efficiency 1: no category jump, shortcuts, bulk actions; 3,505 tab stops.
8 Minimalism 2: echo tags, one shared date, 2,034 row buttons.
9 Error recovery 2: load failure has no Retry.
10 Help 3: concise help page.

## Specificity
Category-interchangeable CRUD list; gap is information architecture. Detector: 0 findings (CLI and overlay; preview without CSP). No user-visible overlay remains.

## Collapse verdict
Gives an overview (~67 screens to ~2), but `today` (183) still opens to ~16 screens. If used: closed by default, open state kept in JS (render() rebuilds list), search/filters force open, expand/collapse all.
Recommended: category index with counts (left rail wide, picker narrow), one category at a time, in the URL; search across all grouped by category.

## Priority issues
- [P1] No overview or category navigation. Fix: category index. (shape, layout)
- [P1] 185 of 678 titles are just "YouTube" variants (102 in today, 48 in FIT). Fix: fallback label with URL path/video ID, strip "(N)" and " - YouTube", find import cause (unverified guess: unloaded tabs), optional backfill with consent. (harden)
- [P1] Actions: off-screen feedback, no Undo, focus lost, clicks dropped while busy. Fix: fixed toast with Undo, queue writes, move focus. (harden)
- [P2] Noise: 526 tags repeat the category, all dates identical, three buttons per row, tag bar 195px on mobile. Fix: hide echo tags, compact rows, overflow menu, narrow tag bar to view. (distill)
- [P2] Imported taxonomy and weak cleanup: no multi-select, no merge confirm. (shape)

## Personas
Alex: no `/` search, category jump or bulk triage. Sam: 33 tab stops before first title, no skip link, focus lost, repeated "Delete: YouTube" labels, result changes not announced. Casey (low weight per spec): first link at y=542, 105 screens, 23-26px targets.

## Strengths
Readable light/dark styling, text contrast passes AA; search, counts, labels; well-guarded Delete and specific messages.

## Minor
~100px gap under tag bar; filtering while scrolled does not return to top; no result count; typo `entrepeneur`; Manage dialog opens with a 363-char count run.

## Questions
Library to browse or queue to empty? What does `today` mean tomorrow? Why a `fit` tag in FIT?
