#!/bin/sh
# iOS masks the full canvas. Render the notebook without the Mac tile and shadow.
set -eu
cd "$(dirname "$0")/.."
sed -e 's/viewBox="0 0 1024 1024"/viewBox="100 100 824 824"/' \
    -e '/<use xlink:href="#tile" y=/d' \
    -e 's|<use xlink:href="#tile" fill=.*|<rect width="1024" height="1024" fill="url(#porcelain)"/>|' \
    native/Idee.svg | rsvg-convert -b white -w 1024 -h 1024 \
    -o ios/Assets.xcassets/AppIcon.appiconset/Idee.png
