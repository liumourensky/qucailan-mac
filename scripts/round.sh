#!/bin/bash
set -euo pipefail
mkdir -p "$QCX_SHOTS" "$QA_ROOT" release
export TMPDIR="$(cd "$QA_ROOT" && pwd -P)"
export QA_ROOT="$TMPDIR"
export NODE_NO_WARNINGS=1
export QCX_OFFLINE=1
if [[ -z "${QCX_EXE:-}" ]]; then export QCX_EXE="$PWD/out/image/取菜篮.app/Contents/MacOS/取菜篮"; fi
n=$1
echo "Round $n / $(sw_vers -productVersion) $(uname -m)" | tee "evidence/$n.txt"
if [[ "$n" != cross ]]; then
  echo "round=$n" >> "$GITHUB_OUTPUT"
fi
init() {
  npm install --global pnpm@11.25.0 --ignore-scripts
  pnpm install --frozen-lockfile --ignore-scripts
  python3 scripts/models.py
  pnpm check
  pnpm test | tee evidence/unit.log
  test "$(awk '/^# tests /{print $3}' evidence/unit.log)" -ge 122
  grep -qx '# skipped 0' evidence/unit.log
  grep -qx '# cancelled 0' evidence/unit.log
  pnpm build
  if grep -El 'backdrop-(blur|filter)' dist/ui/assets/*.css; then exit 1; fi
}
app() {
  bash scripts/media.sh
  pnpm run package
  test -x "$QCX_EXE"
}
case "$n" in
  01)
    test "$(uname -m)" = arm64
    node scripts/privacy.mjs | tee evidence/privacy.json
    init
    app
    echo "QCX_EXE=$QCX_EXE" >> "$GITHUB_ENV"
    ;;
  02) node --test tests/mac.mjs > evidence/boundaries.log ;;
  03)
    node tests/qa-txn.mjs
    node tests/after-publish.mjs
    node tests/stress.mjs | tee evidence/endurance.json
    ;;
  04)
    node --test tests/s3.mjs tests/mac.mjs > evidence/bundle.log
    node tests/compat.mjs
    python3 tests/large-check.py
    ;;
  05)
    node tests/integrity.mjs
    node tests/engines.mjs
    ;;
  06)
    node tests/studio.mjs
    ;;
  07)
    node tests/loopback.mjs
    node tests/qa-gate.mjs
    node tests/mcp-sdk.mjs
    node tests/keychain.mjs
    ;;
  08)
    bash scripts/dmg.sh
    bash scripts/mount.sh
    QCX_EXE="$(sed -n 's/^QCX_EXE=//p' "$GITHUB_ENV" | tail -1)" node tests/cold.mjs
    ;;
  09)
    node tests/layout.mjs
    node tests/dispatch.mjs
    node tests/qa-more.mjs
    node tests/qa-edge.mjs
    node tests/studio.mjs
    node tests/check-monitor.mjs
    ;;
  10) node tests/kitchen.mjs ;;
  11)
    node tests/qa-recovery.mjs
    node tests/shutdown.mjs
    ;;
  12)
    node scripts/privacy.mjs | tee evidence/privacy.json
    init
    if [[ "$(uname -m)" = x86_64 ]]; then
      app
      bash scripts/dmg.sh
      bash scripts/offline.sh
    else
      test "$(sw_vers -productVersion | cut -d. -f1)" -ge 26
    fi
    bash scripts/mount.sh
    ;;
  cross)
    bash scripts/native-audit.sh "$(dirname "$QCX_EXE")/.."
    node tests/cold.mjs
    node tests/integrity.mjs
    node tests/engines.mjs
    node tests/studio.mjs
    node tests/dispatch.mjs
    node tests/kitchen.mjs
    node tests/shutdown.mjs
    node tests/check-monitor.mjs
    ;;
  *) exit 2 ;;
esac
echo "PASS $n" | tee -a "evidence/$n.txt" >> "$GITHUB_STEP_SUMMARY"
