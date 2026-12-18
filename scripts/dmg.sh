#!/bin/bash
set -euo pipefail
arch=$(node -p process.arch)
mkdir -p release out/dmg-tool
pkg="release/取菜篮-v1.0.0-mac-$arch"
if [[ ! -f vendor/create-dmg.tar.gz ]]; then
  [[ "${OFFLINE_MODE:-0}" != 1 ]]
  curl --proto '=https' -fsSL --retry 4 https://codeload.github.com/create-dmg/create-dmg/tar.gz/refs/tags/v1.2.2 -o vendor/create-dmg.tar.gz
fi
echo "18e8dd7db06c9d6fb590c7877e1714b79b709f17d1d138bd65e4910cc82391bc  vendor/create-dmg.tar.gz" | shasum -a 256 -c -
tar xf vendor/create-dmg.tar.gz -C out/dmg-tool --strip-components 1
ditto -c -k --keepParent --sequesterRsrc 'out/image/取菜篮.app' "$pkg.zip"
# makehybrid can add FinderInfo to executable files. Clear these volume-only
# attributes before compression, then verify the entire app on the writable HFS+ volume.
python3 - <<'PY'
from pathlib import Path
p=Path('out/dmg-tool/create-dmg')
s=p.read_text()
needle='# Make the top window open itself on mount:'
assert s.count(needle)==1
p.write_text(s.replace(needle,'''xattr -cr "$MOUNT_DIR/取菜篮.app"
codesign --verify --deep --strict "$MOUNT_DIR/取菜篮.app"
'''+needle))
PY
bash out/dmg-tool/create-dmg --sandbox-safe --skip-jenkins --volname 取菜篮 --volicon build/basket.icns \
  --app-drop-link 430 150 "$pkg.dmg" out/image
hdiutil verify "$pkg.dmg"

