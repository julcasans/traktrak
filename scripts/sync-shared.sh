#!/bin/sh
# Chrome cannot load files outside the extension folder, so it keeps copies.
# Run this after editing any of these files in docs/. The tests fail if they drift.
cd "$(dirname "$0")/.." && cp docs/core.js docs/store.js docs/ui.js docs/base.css extension/shared/
