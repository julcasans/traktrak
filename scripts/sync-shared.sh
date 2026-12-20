#!/bin/sh
# Chrome cannot load files outside the extension folder, so it keeps copies.
# Run this after editing any of these files in docs/. The tests fail if they drift.
# The extension has no storage code (user-storage-spec.md §7): only these are shared.
cd "$(dirname "$0")/.." || exit 1
cp docs/core.js docs/i18n.js docs/base.css extension/shared/
# The public site (site/) is deployed on its own, so it has copies of the look too.
mkdir -p site/fonts && cp docs/base.css docs/fonts.css site/ && cp docs/fonts/*.woff2 docs/fonts/*.txt site/fonts/
