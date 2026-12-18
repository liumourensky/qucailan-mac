#!/bin/bash
set -euo pipefail
arch=$(node -p process.arch)
mount=$(mktemp -d)
dest="$(mktemp -d)/取菜篮 终验 v1.0"
mkdir "$dest"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "release/取菜篮-v1.0.0-mac-$arch.dmg"
trap 'hdiutil detach "$mount"' EXIT
codesign --verify --deep --strict "$mount/取菜篮.app"
ditto "$mount/取菜篮.app" "$dest/取菜篮.app"
codesign --verify --deep --strict "$dest/取菜篮.app"
echo "QCX_EXE=$dest/取菜篮.app/Contents/MacOS/取菜篮" >> "$GITHUB_ENV"

