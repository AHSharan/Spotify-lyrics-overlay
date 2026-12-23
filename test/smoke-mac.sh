#!/bin/bash
# Installs the freshly built Mac download into a temporary folder, opens it and
# checks that it answers. Needs a Mac; run `npm run build:mac` first.
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
hdiutil attach dist/*.dmg -nobrowse -quiet -mountpoint "$work/dmg"
cp -R "$work/dmg/Spotify Lyrics Overlay.app" "$work/"
hdiutil detach "$work/dmg" -quiet
app="$work/Spotify Lyrics Overlay.app"

codesign --verify --deep --strict "$app"
lipo -archs "$app/Contents/MacOS/Spotify Lyrics Overlay"

"$app/Contents/MacOS/Spotify Lyrics Overlay" --user-data-dir="$work/data" > "$work/log" 2>&1 &
pid=$!
trap 'cat "$work/log"; kill $pid 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  config=$(curl -s -m 2 http://127.0.0.1:8888/api/config || true)
  [ -n "$config" ] && break
  sleep 1
done
echo "$config"
# false means the Spotify helper started, so nobody is asked to connect first.
grep -q '"needsLogin":false' <<< "$config"
pgrep -fl 'mac.js watch'

sleep 3
screencapture -x dist/smoke-mac.png || true
if grep -E 'Failed to load|Server failed to start' "$work/log"; then exit 1; fi

kill $pid
sleep 2
if pgrep -f 'mac.js watch'; then echo 'The helper outlived the app'; exit 1; fi
echo 'The Mac app works'
