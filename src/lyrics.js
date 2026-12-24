// Lyrics lookup: timed lyrics from LRCLIB, falling back to plain text from Lyrics.ovh.
const LRCLIB = 'https://lrclib.net/api';
const TIMEOUT_MS = 8000;

// Timestamps only line up if it is the same recording, so a live or extended
// version with the same title must not lend its timings.
const MAX_DURATION_DRIFT_S = 3;

// ---------- parsing ----------

// Turns LRC text into [{ time, text }], time in ms, in playback order.
function parseLrc(lrc) {
  const out = [];
  const offsetTag = /^\[offset:\s*([+-]?\d+)\s*\]/im.exec(lrc || '');
  const offset = offsetTag ? parseInt(offsetTag[1], 10) : 0; // positive = lyrics appear sooner

  for (const raw of (lrc || '').split(/\r?\n/)) {
    const stamps = [];
    let rest = raw.trim();
    let m;
    // One line can carry several stamps when a chorus repeats: [00:10.00][01:20.00]text
    while ((m = /^\[(\d+):(\d{1,2}(?:[.:]\d+)?)\]\s*/.exec(rest))) {
      stamps.push(Number(m[1]) * 60000 + Number(m[2].replace(':', '.')) * 1000);
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue;

    const text = rest.replace(/<\d+:\d{1,2}(?:[.:]\d+)?>\s*/g, '').trim(); // word-level stamps
    for (const t of stamps) out.push({ time: Math.max(0, Math.round(t - offset)), text: text });
  }

  return out.sort(function (a, b) { return a.time - b.time; });
}

// ---------- matching ----------

// Spotify decorates titles in ways the lyrics databases mostly do not:
// "Song - Remastered 2011", "Song (feat. Someone)".
function cleanTitle(title) {
  return title
    .replace(/\s*[([](?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(?:\d{4}\s+)?(?:digital\s+)?(?:remaster(?:ed)?|mono|stereo|single version|album version|radio edit)\b.*$/i, '')
    .trim() || title;
}

function normalise(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

// "Tyler, The Creator feat. Someone" -> "|tyler|creator|someone|"
function credits(artist) {
  return '|' + (artist || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .split(/[,;&+/|()[\]]|\s(?:feat|ft|featuring|with|and|x|vs)\b\.?\s/)
    .map(function (name) { return name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /, ''); })
    .filter(Boolean)
    .join('|') + '|';
}

// 2: credited by that name, alone or among others. 1: the name is part of a longer one,
// which may be somebody else ("Future" and "Future Islands"). 0: no.
function artistMatch(name, wanted) {
  if (!normalise(name) || !normalise(wanted)) return 0;
  if (normalise(name) === normalise(wanted)) return 2;
  const a = credits(name);
  const b = credits(wanted);
  if (a === '||' || b === '||') return 0;
  if (a.includes(b)) return 2;
  const words = [a, b].map(function (s) { return ' ' + s.replace(/\|/g, ' ').trim().replace(/\s+/g, ' ') + ' '; });
  return words[0].includes(words[1]) || words[1].includes(words[0]) ? 1 : 0;
}

function closeEnough(record, durationS) {
  return !durationS || !record.duration || Math.abs(record.duration - durationS) <= MAX_DURATION_DRIFT_S;
}

// Best hit from an LRCLIB search: right artist first, then timed, then closest length.
function pickBest(records, query) {
  const wantTitle = normalise(cleanTitle(query.track));

  const matches = (records || []).filter(function (r) {
    if (normalise(cleanTitle(r.trackName || '')) !== wantTitle) return false;
    const match = artistMatch(r.artistName, query.artists[0]);
    // A doubtful name needs the length to agree.
    return match === 2 || (match === 1 && r.duration && query.durationS && closeEnough(r, query.durationS));
  });

  function score(r) {
    const usable = r.syncedLyrics && closeEnough(r, query.durationS);
    const drift = query.durationS && r.duration ? Math.abs(r.duration - query.durationS) : 0;
    const sure = artistMatch(r.artistName, query.artists[0]) === 2;
    return (sure ? 0 : 1000000) + (usable ? 0 : 100000) + drift;
  }
  return matches.sort(function (a, b) { return score(a) - score(b); })[0] || null;
}

// LRCLIB record -> what the renderer consumes, or null if there is nothing in it.
function toResult(record, durationS) {
  if (!record) return null;
  if (record.instrumental) return { instrumental: true, synced: null, plain: null, source: 'lrclib' };

  const timed = record.syncedLyrics ? parseLrc(record.syncedLyrics) : [];
  const synced = timed.some(function (l) { return l.text; }) && closeEnough(record, durationS) ? timed : null;
  const plain =
    record.plainLyrics || timed.map(function (l) { return l.text; }).join('\n').trim() || null;

  return synced || plain
    ? { instrumental: false, synced: synced, plain: plain, source: 'lrclib' }
    : null;
}

// ---------- fetching ----------

// Resolves to null for "no such song" and throws for anything temporary, so the
// caller never mistakes an outage for a song without lyrics.
async function getJson(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'spotify-lyrics-overlay' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (r.status === 404 || r.status === 400) return null;
  if (!r.ok) throw new Error(new URL(url).host + ' returned ' + r.status);
  return r.json();
}

function lrclibGet(artist, track, durationS) {
  const q = new URLSearchParams({ artist_name: artist, track_name: track });
  if (durationS) q.set('duration', String(Math.round(durationS)));
  return getJson(LRCLIB + '/get?' + q);
}

async function fromLrclib(query) {
  const title = cleanTitle(query.track);
  const lead = query.artists[0];
  const all = query.artists.join(', ');

  // A collaboration may be filed under every artist or only the lead one.
  const names = all === lead ? [lead] : [all, lead];
  const direct = await Promise.allSettled(
    names.map(function (name) { return lrclibGet(name, title, query.durationS); })
  );
  const found = direct
    .map(function (d) { return d.status === 'fulfilled' ? toResult(d.value, query.durationS) : null; })
    .filter(Boolean);

  const exact = found.find(function (f) { return f.synced || f.instrumental; });
  if (exact) return exact;

  const hits = await getJson(
    LRCLIB + '/search?' + new URLSearchParams({ artist_name: lead, track_name: title })
  );
  const searched = toResult(pickBest(hits, query), query.durationS);
  if (searched && (searched.synced || !found.length)) return searched;
  if (found.length) return found[0];

  const failed = direct.find(function (d) { return d.status === 'rejected'; });
  if (failed) throw failed.reason;
  return null;
}

async function fromLyricsOvh(query) {
  const j = await getJson(
    'https://api.lyrics.ovh/v1/' +
      encodeURIComponent(query.artists[0]) + '/' + encodeURIComponent(cleanTitle(query.track))
  );
  const plain = j && j.lyrics ? j.lyrics.trim() : '';
  return plain ? { instrumental: false, synced: null, plain: plain, source: 'lyrics.ovh' } : null;
}

// query: { artists: [string], track: string, durationS: number|0 }
// Returns { result, complete }. complete is false when a source was unreachable,
// meaning the answer may improve later and should not be cached.
async function findLyrics(query, legacyPlain) {
  let complete = true;

  try {
    const hit = await fromLrclib(query);
    if (hit) return { result: hit, complete: true };
  } catch (e) {
    console.warn('lrclib lookup failed:', e.message);
    complete = false;
  }

  if (legacyPlain) {
    return {
      result: { instrumental: false, synced: null, plain: legacyPlain, source: 'cache' },
      complete: complete
    };
  }

  try {
    return { result: await fromLyricsOvh(query), complete: complete };
  } catch (e) {
    console.warn('lyrics.ovh lookup failed:', e.message);
    return { result: null, complete: false };
  }
}

module.exports = { parseLrc, cleanTitle, pickBest, toResult, findLyrics };
