#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work="$(mktemp -d)"
trap '[ ! -f "$work/test" ] || rm "$work/test"; rmdir "$work"' EXIT
xcrun swiftc -import-objc-header native/Cloud.h ios/Folder.swift ios/Images.swift \
  ios/ShareInbox.swift ios/ShareReceiver.swift ios/tests/ShareTests.swift -o "$work/test"
"$work/test"
