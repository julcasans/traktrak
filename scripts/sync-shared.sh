#!/bin/sh
# Chrome cannot load files outside the extension folder, so it keeps copies.
# Run this after editing any of these files in docs/. The tests fail if they drift.
# The extension has no storage code (user-storage-spec.md §7): only these two are shared.
cd "$(dirname "$0")/.." && cp docs/core.js docs/base.css extension/shared/
