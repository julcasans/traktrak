#!/bin/sh
# Builds the Chrome Web Store upload, dist/traktrak-extension-<version>.zip (chrome-web-store.md).
# The store copy talks to the hosted page only, so the local dev server's address is taken out
# of externally_connectable. Bump "version" in extension/manifest.json before each upload.
set -e
cd "$(dirname "$0")/.."
root=$(pwd)
version=$(node -p "require('./extension/manifest.json').version")
out="$root/dist/traktrak-extension-$version.zip"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

COPYFILE_DISABLE=1 cp -R extension "$tmp/"
node -e '
  const fs = require("fs");
  const file = process.argv[1];
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const matches = manifest.externally_connectable.matches.filter((m) => m.startsWith("https://"));
  if (!matches.length) throw new Error("No https origin left in externally_connectable");
  manifest.externally_connectable.matches = matches;
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
' "$tmp/extension/manifest.json"

mkdir -p dist
rm -f "$out"
(cd "$tmp/extension" && zip -qrX "$out" . -x '.DS_Store' '*/.DS_Store' '._*' '*/._*' 'icons/icon.svg')
echo "$out"
unzip -l "$out" | tail -n +4 | sed '$d' | sed '$d'
