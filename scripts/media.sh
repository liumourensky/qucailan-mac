#!/bin/bash
set -euo pipefail
root="$PWD"
cpu=$(uname -m)
case "$cpu" in arm64|x86_64) ;; *) exit 2;; esac
export MACOSX_DEPLOYMENT_TARGET=12.0
export LC_ALL=C
cache="$root/vendor"
src=$(mktemp -d)
prefix="$src/install"
bin="$root/resources/bin"
mkdir -p "$cache" "$bin" "$prefix/lib/pkgconfig" "$root/evidence"
key=$(shasum -a 256 scripts/media.sh scripts/relocate.py | shasum -a 256 | cut -d' ' -f1)
bundle="$cache/native-$cpu-$key"
if [[ -f "$bundle/manifest" ]] && (cd "$bundle" && shasum -a 256 -c manifest); then
  ditto "$bundle/bin" "$bin"
  bash scripts/native-audit.sh "$bin"
  exit 0
fi
fetch() {
  if [[ ! -f "$cache/$1" ]]; then
    [[ "${OFFLINE:-0}" != 1 ]]
    curl --proto '=https' -fsSL --retry 4 "$2" -o "$cache/$1.tmp"
    mv "$cache/$1.tmp" "$cache/$1"
  fi
  echo "$3  $cache/$1" | shasum -a 256 -c -
  mkdir "$src/$4"
  tar -xf "$cache/$1" -C "$src/$4" --strip-components 1
}
fetch openh264.tar.gz https://codeload.github.com/cisco/openh264/tar.gz/refs/tags/v2.6.0 558544ad358283a7ab2930d69a9ceddf913f4a51ee9bf1bfb9e377322af81a69 openh264
fetch ffmpeg.tar.xz https://ffmpeg.org/releases/ffmpeg-7.1.2.tar.xz 089bc60fb59d6aecc5d994ff530fd0dcb3ee39aa55867849a2bbc4e555f9c304 ffmpeg
cd "$src/openh264"
make -j"$(sysctl -n hw.ncpu)" OS=darwin ARCH="$cpu" USE_ASM=No PREFIX="$prefix" install-shared
cp LICENSE "$bin/OpenH264-LICENSE.txt"
cd "$src/ffmpeg"
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig"
export PKG_CONFIG_LIBDIR="$PKG_CONFIG_PATH"
more=()
if [[ "$cpu" == x86_64 ]] && ! command -v nasm; then more+=(--disable-x86asm); fi
./configure --prefix="$prefix" --arch="$cpu" --enable-version3 --disable-gpl --disable-nonfree \
  --enable-shared --disable-static --disable-autodetect --disable-doc --disable-debug --disable-ffplay \
  --enable-videotoolbox --enable-audiotoolbox --enable-libopenh264 --enable-zlib --disable-network \
  --extra-cflags="-I$prefix/include" --extra-ldflags="-L$prefix/lib" ${more[@]+"${more[@]}"}
make -j"$(sysctl -n hw.ncpu)" > "$src/build.log" || { tail -n 80 "$src/build.log"; exit 1; }
make install > "$src/install.log"
cp COPYING.LGPLv3 "$bin/FFMPEG_LICENSE.txt"
cp COPYING.GPLv3 "$bin/FFMPEG_REFERENCED_LICENSE.txt"
cp "$prefix/bin/ffmpeg" "$prefix/bin/ffprobe" "$bin"
cp -P "$prefix"/lib/*.dylib "$bin/"
cd "$root"
python3 scripts/relocate.py "$bin"
mkdir -p "$bundle"
ditto "$bin" "$bundle/bin"
(cd "$bundle" && shasum -a 256 bin/* > manifest)
"$bin/ffmpeg" -buildconf > evidence/config.txt 2>&1
"$bin/ffmpeg" -encoders > evidence/encoders.txt 2>&1
grep -q h264_videotoolbox evidence/encoders.txt
grep -q libopenh264 evidence/encoders.txt
bash scripts/native-audit.sh "$bin"

