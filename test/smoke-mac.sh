#!/bin/bash
# Installs the freshly built Mac download into a temporary folder, opens it and
# checks that it works. Needs a Mac; run `npm run build:mac` first.
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
hdiutil attach dist/*.dmg -nobrowse -quiet -mountpoint "$work/dmg"
cp -R "$work/dmg/Spotify Lyrics Overlay.app" "$work/"
hdiutil detach "$work/dmg" -quiet
app="$work/Spotify Lyrics Overlay.app"

codesign --verify --deep --strict "$app"
lipo -archs "$app/Contents/MacOS/Spotify Lyrics Overlay"
plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist"

program="$app/Contents/MacOS/Spotify Lyrics Overlay"
"$program" --user-data-dir="$work/data" --remote-debugging-port=9333 > "$work/log" 2>&1 &
pid=$!
trap 'cat "$work/log"; kill $pid 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  status=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8888/api/config || true)
  [ "$status" != 000 ] && break
  sleep 1
done
[ "$status" = 403 ] # it is up, and answers nobody but the overlay's own page
pgrep -fl 'mac.js watch'

sleep 3
# Looks from inside the page, as only that has the key.
node - <<'JS'
const inPage = async function () {
  const wait = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };
  const settings = document.getElementById('settingsBtn');
  const seen = await (await fetch(window.env.API_ORIGIN + '/api/config')).json();
  seen.title = document.getElementById('title').textContent;
  seen.shortcut = document.querySelector('kbd').textContent;
  seen.fonts = (await window.queryLocalFonts()).length;
  seen.closed = window.innerHeight;
  settings.click();
  await wait(1000);
  seen.open = window.innerHeight;
  settings.click();
  await wait(1000);
  seen.closedAgain = window.innerHeight;
  return seen;
};
(async function () {
  const pages = await (await fetch('http://127.0.0.1:9333/json')).json();
  const socket = new WebSocket(pages.find(function (p) { return p.url.endsWith('renderer.html'); }).webSocketDebuggerUrl);
  await new Promise(function (done) { socket.onopen = done; });
  const answer = new Promise(function (done) { socket.onmessage = function (m) { done(JSON.parse(m.data)); }; });
  socket.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: { expression: '(' + inPage + ')()', awaitPromise: true, returnByValue: true, userGesture: true }
  }));
  const seen = (await answer).result.result.value;
  console.log(seen);
  // needsLogin is false when the Spotify helper started, so nobody is asked to connect first.
  const good = seen && seen.needsLogin === false && seen.title === 'Nothing playing' && seen.shortcut === '⌘⇧L' &&
    seen.fonts > 0 && seen.closed === 70 && seen.open === 420 && seen.closedAgain === 70;
  process.exit(good ? 0 : 1);
})().catch(function (e) { console.error(e); process.exit(1); });
JS

# Opening it again must not start a second one.
"$program" --user-data-dir="$work/data" > "$work/second" 2>&1 &
sleep 5
grep 'already open' "$work/second"

screencapture -x dist/smoke-mac.png || true
if grep -E 'Failed to load|Server failed to start' "$work/log"; then exit 1; fi

kill $pid
sleep 2
if pgrep -f 'mac.js watch'; then echo 'The helper outlived the app'; exit 1; fi
echo 'The Mac app works'
