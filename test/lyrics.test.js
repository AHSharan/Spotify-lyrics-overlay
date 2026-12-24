const test = require('node:test');
const assert = require('node:assert');
const { parseLrc, cleanTitle, pickBest, toResult, findLyrics } = require('../src/lyrics.js');

function withFetch(handler, run) {
  const real = global.fetch;
  global.fetch = async function (url) { return handler(new URL(String(url))); };
  return run().finally(function () { global.fetch = real; });
}
function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200 });
}

test('parseLrc reads stamps, repeats, breaks and word stamps in order', function () {
  const lines = parseLrc('[ar:X]\n[00:20.50][00:05.00]chorus\r\n[00:12.3]\n[00:15.00]<00:15.00>two <00:15.40>words');
  assert.deepStrictEqual(lines, [
    { time: 5000, text: 'chorus' },
    { time: 12300, text: '' },
    { time: 15000, text: 'two words' },
    { time: 20500, text: 'chorus' }
  ]);
});

test('parseLrc applies the offset tag and tolerates junk', function () {
  assert.deepStrictEqual(parseLrc('[offset:+500]\n[00:02.00]a'), [{ time: 1500, text: 'a' }]);
  assert.deepStrictEqual(parseLrc('no stamps here'), []);
  assert.deepStrictEqual(parseLrc(null), []);
});

test('cleanTitle drops decoration but keeps real titles', function () {
  assert.equal(cleanTitle('Heroes - 2017 Remaster'), 'Heroes');
  assert.equal(cleanTitle('Song (feat. Someone Else)'), 'Song');
  assert.equal(cleanTitle('Stay (with Someone)'), 'Stay');
  assert.equal(cleanTitle('Dancing With Myself'), 'Dancing With Myself');
  assert.equal(cleanTitle('Wake Me Up - Live'), 'Wake Me Up - Live');
});

test('pickBest wants the same song, then timed lyrics, then the closest length', function () {
  const q = { artists: ['Lorde'], track: 'Ribs', durationS: 258 };
  const best = pickBest([
    { id: 1, trackName: 'Ribs', artistName: 'Someone', duration: 258, syncedLyrics: 'x' },
    { id: 2, trackName: 'Ribs', artistName: 'Lorde', duration: 258 },
    { id: 3, trackName: 'Ribs', artistName: 'Lorde', duration: 259, syncedLyrics: 'x' },
    { id: 4, trackName: 'Ribs', artistName: 'Lorde', duration: 400, syncedLyrics: 'x' }
  ], q);
  assert.equal(best.id, 3);
  assert.equal(pickBest([{ trackName: 'Other', artistName: 'Lorde' }], q), null);
});

test('timings from a different-length recording are not used', function () {
  const r = toResult({ duration: 300, syncedLyrics: '[00:01.00]hi', plainLyrics: 'hi' }, 200);
  assert.equal(r.synced, null);
  assert.equal(r.plain, 'hi');
});

test('falls back to lyrics.ovh with the lead artist only', async function () {
  let ovhPath = '';
  await withFetch(function (u) {
    if (u.host === 'lrclib.net') return u.pathname.endsWith('/search') ? json([]) : json({}, 404);
    ovhPath = u.pathname;
    return json({ lyrics: 'la la' });
  }, async function () {
    const r = await findLyrics({ artists: ['A', 'B'], track: 'T', durationS: 100 });
    assert.equal(r.result.plain, 'la la');
    assert.equal(r.complete, true);
    assert.equal(ovhPath, '/v1/A/T');
  });
});

test('an outage is reported as incomplete, not as a song without lyrics', async function () {
  await withFetch(function () { return json({}, 503); }, async function () {
    const r = await findLyrics({ artists: ['A'], track: 'T', durationS: 100 });
    assert.deepStrictEqual(r, { result: null, complete: false });
  });
});

test('pickBest does not take a similarly named artist for the right one', function () {
  const timed = { syncedLyrics: 'x' };
  const by = function (artistName, duration, more) {
    return Object.assign({ trackName: 'Run', artistName: artistName, duration: duration }, more);
  };
  const pick = function (artist, records) {
    return (pickBest(records, { artists: [artist], track: 'Run', durationS: 200 }) || {}).artistName;
  };
  assert.equal(pick('Future', [by('Future Islands', 200, timed), by('Future', 200)]), 'Future');
  assert.equal(pick('Future', [by('Future Islands', 260, timed)]), undefined);
  assert.equal(pick('Low', [by('Marlowe', 200, timed)]), undefined);
  // Still the same artist, however they are credited.
  for (const name of ['Future feat. Drake', 'Drake & Future', 'Drake, Future', 'The Future', 'FUTURE']) {
    assert.equal(pick('Future', [by('Future', 200), by(name, 201, timed)]), name);
  }
  assert.equal(pick('Tyler, The Creator', [by('Tyler, The Creator ft. X', 230, timed)]), 'Tyler, The Creator ft. X');
  assert.equal(pick('AC/DC', [by('ACDC', 230)]), 'ACDC');
  assert.equal(pick('米津玄師', [by('米津玄師', 230)]), '米津玄師');
});
