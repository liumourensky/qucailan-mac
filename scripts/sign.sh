#!/bin/bash
set -euo pipefail
app=$1
sign() {
  echo "Signing ${!#}"
  codesign --force --timestamp=none --options runtime --sign - "$@"
}
while IFS= read -r -d '' part; do
  if [[ -d "$part" ]]; then
    case "$part" in
      *.app|*.xpc) sign --entitlements build/entitlements.mac.inherit.plist "$part";;
      *.framework) sign "$part";;
    esac
  elif [[ "$part" == */Contents/MacOS/* ]] || [[ "$part" == */"${part##*/}.framework"/Versions/*/"${part##*/}" ]]; then
    # Signing a CFBundleExecutable also seals its enclosing bundle.
    # Let the bundle pass sign these only after all nested code is sealed.
    continue
  elif file -b "$part" | grep -q 'Mach-O'; then
    sign "$part"
  fi
done < <(find "$app/Contents" -depth \( -type f -o -name '*.app' -o -name '*.framework' -o -name '*.xpc' \) -print0)
sign --entitlements build/entitlements.mac.plist "$app"
codesign --verify --deep --strict --verbose=2 "$app" 2> evidence/signature.txt
codesign -d --entitlements :- "$app" > evidence/entitlements.plist
plutil -lint "$app/Contents/Info.plist" evidence/entitlements.plist
grep -q 'allow-jit' evidence/entitlements.plist
test -s "$app/Contents/Resources/basket.icns"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$app/Contents/Info.plist")" = basket.icns

