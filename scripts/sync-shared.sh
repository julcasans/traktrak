#!/bin/sh
# Chrome cannot load files outside the extension folder, so it keeps copies.
# Run this after editing any of these files in docs/. The tests fail if they drift.
# store.js and ui.js are no longer copied: the extension keeps its GitHub versions until
# its rework (user-storage-spec.md §7), which removes its storage code.
cd "$(dirname "$0")/.." && cp docs/core.js docs/base.css extension/shared/
