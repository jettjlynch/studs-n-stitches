#!/bin/bash
# Builds dist/StudsNStitches.app (universal, ad-hoc signed) and dist/StudsNStitches-mac.zip from web/.
# Needs Xcode command line tools (swiftc, codesign, iconutil, lipo, ditto), Python 3 and Pillow for the icon.
set -euo pipefail
cd "$(dirname "$0")/.."
PY=python3; [ -x .venv/bin/python ] && PY=.venv/bin/python
# Fail before archiving a working build if an input is missing.
for input in app/StudsNStitches.swift app/Info.plist app/make_icon.py app/web_files.py; do
  [ -s "$input" ] || { echo "Missing build input: $input" >&2; exit 1; }
done
$PY app/web_files.py web
APP=dist/StudsNStitches.app
ZIP=dist/StudsNStitches-mac.zip
TAG=$(date +%Y%m%d-%H%M%S)-$$
ARCHIVE="dist/_bak/$(date +%Y-%m)/$TAG"
mkdir -p "$ARCHIVE"
[ ! -e "$APP" ] || mv "$APP" "$ARCHIVE/StudsNStitches.app"
[ ! -e "$ZIP" ] || mv "$ZIP" "$ARCHIVE/StudsNStitches-mac.zip"
BUILD="dist/.build-$TAG"
RESOURCES="$APP/Contents/Resources"
mkdir -p "$APP/Contents/MacOS" "$RESOURCES" "$BUILD"
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12.0" app/StudsNStitches.swift -o "$BUILD/StudsNStitches-$arch"
done
lipo -create "$BUILD/StudsNStitches-arm64" "$BUILD/StudsNStitches-x86_64" -output "$APP/Contents/MacOS/StudsNStitches"
cp app/Info.plist "$APP/Contents/Info.plist"
# Every file in web/, subfolders included, except hidden files and _bak.
(cd web && find . -mindepth 1 \( -name '.*' -o -name _bak \) -prune -o -type f -print) >"$BUILD/web-files"
while IFS= read -r file; do
  mkdir -p "$(dirname "$RESOURCES/$file")"
  cp "web/$file" "$RESOURCES/$file"
  cmp "web/$file" "$RESOURCES/$file"
done <"$BUILD/web-files"
$PY app/web_files.py "$RESOURCES"
# The icon tool keeps its working files beside its output, so draw outside the app.
$PY app/make_icon.py "$BUILD/AppIcon.icns"
cp "$BUILD/AppIcon.icns" "$RESOURCES/AppIcon.icns"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
ditto -c -k --keepParent "$APP" "$ZIP"
# Retain compiler outputs and prior bundles for rollback.
echo "built $APP and $ZIP"
