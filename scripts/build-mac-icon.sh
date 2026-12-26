#!/bin/sh
# Regenerate the checked-in icon on macOS with librsvg and Xcode's iconutil.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
icons="$work/Idee.iconset"
mkdir "$icons"
for size in 16 32 128 256 512; do
  stem="$icons/icon_${size}x${size}"
  rsvg-convert -w "$size" native/Idee.svg -o "$stem.png"
  rsvg-convert -w "$((size * 2))" native/Idee.svg -o "$stem@2x.png"
done
iconutil -c icns "$icons" -o "$work/icon.icns"
mv "$work/icon.icns" electron/icons/icon.icns
