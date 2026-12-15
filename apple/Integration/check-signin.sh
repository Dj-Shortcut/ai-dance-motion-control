#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
d="$(mktemp -d "$TMPDIR/rig-signin.XXXXXXXX")"
trap 'rm -f "$d/SignInProbe"; rmdir "$d" 2>/dev/null || true' EXIT
files=()
for file in apple/Studio/*.swift; do
  [[ "$file" == apple/Studio/RIGApp.swift ]] || files+=("$file")
done
xcrun swiftc -parse-as-library -swift-version 5 -D RIG_APPLE_HTTPS_LOGIN \
  -j 3 "${files[@]}" apple/Integration/SignIn.swift -o "$d/SignInProbe"
node apple/Integration/check-signin.mjs "$d/SignInProbe"
node apple/Integration/check-portrait.mjs "$d/SignInProbe"
