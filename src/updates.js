// Asks GitHub whether a newer version is out, at most once a day. It only ever
// says so: nothing is downloaded or installed.
const LATEST = 'https://api.github.com/repos/AHSharan/Spotify-lyrics-overlay/releases/latest';
const DAY_MS = 24 * 60 * 60 * 1000;

function isNewer(version, than) {
  const parts = function (v) { return String(v).replace(/^v/, '').split('.').map(Number); };
  const a = parts(version);
  const b = parts(than);
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Resolves to the newer version, or null. `last` is what was saved the time before,
// and `save` keeps the next one. Being offline is not worth reporting.
async function findUpdate(current, last, save, now) {
  let latest = last && last.latest;
  const age = last ? now - last.checkedAt : NaN;
  if (!(age >= 0 && age < DAY_MS)) {
    try {
      const r = await fetch(LATEST, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        latest = String((await r.json()).tag_name || '').replace(/^v/, '');
        save({ checkedAt: now, latest: latest });
      }
    } catch (e) {
      /* the next look will do */
    }
  }
  return isNewer(latest, current) ? latest : null;
}

module.exports = { isNewer: isNewer, findUpdate: findUpdate };
