#!/bin/bash
# Run in a fresh distribution job. Never place credentials or temporary files in release/.
set -euo pipefail
set +x
umask 077
cd "$(dirname "$0")/.."
arch=${1:?Specify arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
if [[ -z "${APPLE_DEVELOPER_ID_P12_BASE64:-}" || -z "${APPLE_DEVELOPER_ID_P12_PASSWORD:-}" ||
      -z "${APPLE_ASC_ISSUER_ID:-}" || -z "${APPLE_ASC_KEY_ID:-}" || -z "${APPLE_ASC_PRIVATE_KEY:-}" ]]; then
  echo 'Apple signing skipped: missing one or more of five Secrets. Keeping the original ad-hoc DMG and ZIP.'
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "signed=false" >> "$GITHUB_OUTPUT"; fi
  exit 0
fi
[[ "$(uname -s)" == Darwin ]]
[[ "$APPLE_ASC_KEY_ID" =~ ^[A-Za-z0-9]+$ ]]
[[ "$APPLE_ASC_ISSUER_ID" =~ ^[A-Fa-f0-9-]+$ ]]
prefix="取菜篮-v1.0.0-mac-$arch"
source_zip="$PWD/release/$prefix.zip"
plist="$PWD/build/macos/entitlements.plist"
test -s "$source_zip"
test ! -e "notarized/$prefix.dmg"
test ! -e "notarized/$prefix.zip"
plutil -lint "$plist"
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/qcl-sign.XXXXXXXX")
keychain="$work/temporary.keychain-db"
key="$work/AuthKey_$APPLE_ASC_KEY_ID.p8"
mounted=0
created=0
cleanup() {
  set +e
  if [[ $mounted == 1 ]]; then hdiutil detach "$work/mount" -force; fi
  if [[ $created == 1 ]]; then
    security list-keychains -d user -s "${previous[@]}"
    security delete-keychain "$keychain"
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
printf '%s' "$APPLE_DEVELOPER_ID_P12_BASE64" | /usr/bin/base64 -D > "$work/cert.p12"
printf '%s\n' "$APPLE_ASC_PRIVATE_KEY" > "$key"
password=$APPLE_DEVELOPER_ID_P12_PASSWORD
auth=(--key "$key" --key-id "$APPLE_ASC_KEY_ID" --issuer "$APPLE_ASC_ISSUER_ID")
unset APPLE_DEVELOPER_ID_P12_BASE64 APPLE_DEVELOPER_ID_P12_PASSWORD APPLE_ASC_PRIVATE_KEY APPLE_ASC_KEY_ID APPLE_ASC_ISSUER_ID
security list-keychains -d user > "$work/search-list"
previous=()
while IFS= read -r line; do
  line=${line#*\"}
  previous+=("${line%\"*}")
done < "$work/search-list"
[[ ${#previous[@]} -gt 0 ]]
pass=$(openssl rand -hex 32)
security create-keychain -p "$pass" "$keychain"
created=1
security set-keychain-settings -lut 10800 "$keychain"
security unlock-keychain -p "$pass" "$keychain"
security import "$work/cert.p12" -P "$password" -k "$keychain" -T /usr/bin/codesign
unset password
rm -f "$work/cert.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$keychain" >/dev/null
unset pass
security list-keychains -d user -s "$keychain" "${previous[@]}"
identity=$(security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application: / {print $2}')
[[ "$identity" =~ ^[0-9A-Fa-f]{40}$ ]] || { echo 'Expected exactly one valid Developer ID Application identity.' >&2; exit 1; }
sign_code() {
  codesign --force --options runtime --timestamp --entitlements "$plist" \
    --keychain "$keychain" --sign "$identity" "$1"
}
notarize() {
  local result="$work/$2.json"
  xcrun notarytool submit "$1" "${auth[@]}" --wait --output-format json > "$result"
  python3 - "$result" <<'PY'
import json,sys
with open(sys.argv[1]) as f:
    data = json.load(f)
print("Notarization submission", data.get("id"), data.get("status"))
if data.get("status") != "Accepted":
    sys.exit("Not accepted. Inspect the submission with xcrun notarytool log.")
PY
}
mkdir "$work/image" "$work/mount"
ditto -x -k "$source_zip" "$work/image"
app="$work/image/取菜篮.app"
test -d "$app"
test ! -L "$app"
codesign --verify --deep --strict --verbose=2 "$app"
python3 scripts/macos_sign_plan.py "$app" > "$work/plan"
test -s "$work/plan"
while IFS= read -r -d '' part; do
  printf 'Signing %s\n' "${part##*/}"
  sign_code "$part"
done < "$work/plan"
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv --verbose=4 "$app" 2>&1 | grep '^Authority=Developer ID Application:' >/dev/null
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/submission.zip"
notarize "$work/submission.zip" app
xcrun stapler staple "$app"
xcrun stapler validate "$app"
# Only the stapled application is allowed in the distribution archives.
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/$prefix.zip"
ln -s /Applications "$work/image/Applications"
dmg="$work/$prefix.dmg"
hdiutil create -volname 取菜篮 -fs HFS+ -srcfolder "$work/image" -format UDZO "$dmg"
codesign --force --timestamp --keychain "$keychain" --sign "$identity" "$dmg"
codesign --verify --strict --verbose=2 "$dmg"
notarize "$dmg" dmg
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
hdiutil verify "$dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$work/mount" "$dmg"
mounted=1
codesign --verify --deep --strict --verbose=2 "$work/mount/取菜篮.app"
xcrun stapler validate "$work/mount/取菜篮.app"
hdiutil detach "$work/mount"
mounted=0
spctl -a -vvv -t exec "$app"
spctl -a -vvv -t open --context context:primary-signature "$dmg"
mkdir -p notarized
cp "$dmg" "$work/$prefix.zip" notarized/
(cd notarized && shasum -a 256 "$prefix.dmg" "$prefix.zip" > SHA256SUMS.txt)
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "signed=true" >> "$GITHUB_OUTPUT"; fi
