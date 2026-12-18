#!/bin/bash
set -euo pipefail
root=$PWD
archive="$root/release/取菜篮-v1.0.0-mac-源码.zip"
git archive --format=zip --output="$archive" HEAD
clean=$(mktemp -d)
unzip -q "$archive" -d "$clean"
ditto "$root/vendor" "$clean/vendor"
export OFFLINE=1 OFFLINE_MODE=1
export npm_config_offline=true
export HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1
export ELECTRON_CACHE="$clean/vendor/electron" ELECTRON_BUILDER_CACHE="$clean/vendor/builder"
cd "$clean"
pnpm install --offline --frozen-lockfile --ignore-scripts
python3 scripts/models.py --offline
pnpm check
pnpm build
python3 - "$root" <<'PY'
from pathlib import Path
import sys, hashlib, json
def manifest(root):
    return {str(f.relative_to(root)):hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted((root/'dist').rglob('*')) if f.is_file()}
old=Path(sys.argv[1])
a,b=manifest(old),manifest(Path('.'))
assert len(a)>10 and a==b, [k for k in a if a[k]!=b.get(k)]
(old/'evidence/offline.json').write_text(json.dumps({'files':len(a),'sha256':hashlib.sha256(json.dumps(a).encode()).hexdigest()}))
PY
bash scripts/media.sh
pnpm run package
bash scripts/dmg.sh
codesign --verify --deep --strict out/image/取菜篮.app

