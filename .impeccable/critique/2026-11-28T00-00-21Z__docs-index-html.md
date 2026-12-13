---
target: docs/index.html
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/Volumes/Crucial X9/Developer/web-works/pages-to-read-later/docs/index.html"
target_fingerprint: "sha256:cdae43c2091c7a10bd6c83608f5588d24f85251914e653ef3403995e963c3591"
target_path: /Volumes/Crucial X9/Developer/web-works/pages-to-read-later/docs/index.html
timestamp: 2026-11-28T00-00-21Z
slug: docs-index-html
closed: true
---
Method: dual-agent (A: a1964132a4c11f552 · B: a2f3173fa08d623f6)

# Critique: docs/index.html (Operate)

## Heuristics: 25/40 (Acceptable)
1 Status 3: Manage only says "Saved." without saying what changed.
2 Real world 3: "git history" and raw GitHub errors leak.
3 Control 2: only latest archive undoable; no undo for merge/rename; Escape drops edits.
4 Consistency 3: list shows cleaned titles, Edit shows raw; some chips filter, some do nothing.
5 Error prevention 2: Delete guarded; Merge is not.
6 Recognition 3: tag bar disappears in single-tag categories.
7 Efficiency 1: no shortcuts, bulk actions or sort.
8 Minimalism 3: category chip repeats on each row; one shared date.
9 Error recovery 2: error persists but no Retry or advice.
10 Help 3: concise help (source read only by reviewer).

## Specificity
Partly authored (category hue system, one-category layout, title cleanup, type). Rows are generic bookmark cards; nothing helps pick what to read.
Detector: CLI 0. Overlay: dark mobile 1 real (search placeholder 3.7:1), 1 false positive (em dashes in saved titles). No user-visible overlay remains.

## Priority issues
- [P1] Merge/rename in Manage run on one click, irreversible in UI (merge reproduced; delete category/tag same path in code; tag rename onto existing not verified). Fix: preview sentence, named confirm button, Undo restoring affected ids. (harden)
- [P1] Rapid archive loses earlier Undo (reproduced: 38>36>37). Toast unnamed, times out, ~900 focusables after the row. Fix: "2 archived · Undo all", name item, z / Cmd+Z. (harden)
- [P1] Large categories hard to retrieve/triage: today 19,058px desktop, 32,564px mobile; search scrolls away; no sort/site/bulk. Fix: sticky bar, "/" to search, sort/group by site, bulk archive/move/tag. (layout, shape)
- [P2] Archiving a category's only link jumps to another category, focus lands on unrelated Archive; Undo does not return. Fix: stay on emptied state with Undo. (harden)
- [P2] Row chips repeating the category are dead filters that switch into search mode. Fix: apply narrowingTags rule to row chips. (distill)

## Strengths
Clear location in both themes and mobile; careful write feedback (persistent error, row and focus kept); cross-category search. Measured text contrast passes except the dark placeholder.

## Personas
Alex: no shortcuts/bulk, only last undo, 34 tab stops before first title. Sam: Undo practically unreachable by keyboard, focus jumps; no screen reader test. Riley: unguarded merge, lost undo, no-op chip, raw title in Edit, Escape discards note.

## Minor
Dark placeholder contrast; mobile header links 32px and chips 28px, first card ~365-380px; search carries into Archive and "all categories" omits view; search "a" 664 rows, ~100ms, no debounce; module load failure leaves blank page with no message; category change not announced.

## Not tested
Motion visually by reviewers, real device, screen reader, 200% zoom, Settings, load-failure states, conflicts.

## Questions
What should home say about "now"? Are 26 imported groups the real taxonomy? Should Archive be the one big action?
