#!/bin/bash
set -euo pipefail
mkdir -p evidence
dir="$1"
ff=$(find "$dir" -name ffmpeg -type f -print -quit)
test -x "$ff"
"$ff" -buildconf > evidence/buildconf.txt 2>&1
for flag in enable-version3 disable-gpl disable-nonfree enable-shared enable-videotoolbox enable-libopenh264; do
  grep -q -- "--$flag" evidence/buildconf.txt
done
"$ff" -L > evidence/ffmpeg-license.txt 2>&1
grep -qi 'lesser general public license' evidence/ffmpeg-license.txt
: > evidence/otool.txt
while IFS= read -r -d '' f; do
  if file -b "$f" | grep -q 'Mach-O'; then
    lipo "$f" -verify_arch "$(uname -m)"
    # Classic otool interprets a trailing parenthesis as an archive member selector.
    safe=$(mktemp)
    cp "$f" "$safe"
    printf 'file %s\n' "$f" >> evidence/otool.txt
    otool -L "$safe" >> evidence/otool.txt
    otool -l "$safe" | awk '/cmd LC_RPATH/{a=1}a && /path /{print;a=0}' >> evidence/otool.txt
    rm -f "$safe"
  fi
done < <(find "$dir" -type f -print0)
test -s evidence/otool.txt
if grep -Ei 'libx26[45]|--enable-(gpl|nonfree)|/opt/homebrew|/usr/local|libpostproc' evidence/buildconf.txt evidence/otool.txt; then exit 1; fi
echo "Native dependency audit passed for $(uname -m)"

