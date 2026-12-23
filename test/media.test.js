const test = require('node:test');
const assert = require('node:assert');
const { takeState, positionOf } = require('../src/media');

const song = function (title, extra) {
  return Object.assign(
    { running: true, title: title, artist: 'A', album: 'B', playing: true, position: 60000, duration: 200000, updated: 1000 },
    extra
  );
};

test('position runs on from the last report while playing', function () {
  assert.equal(positionOf(song('One'), 6000), 65000);
});

test('position stands still when paused and never passes the end', function () {
  assert.equal(positionOf(song('One', { playing: false }), 9000), 60000);
  assert.equal(positionOf(song('One'), 999999), 200000);
});

test('a new song does not inherit the old position', function () {
  const first = takeState(song('One'), { running: false }, 5000);
  const early = takeState(song('Two'), first, 10000);
  assert.equal(positionOf(early, 10400), 400);
  const settled = takeState(song('Two', { position: 700, updated: 10700 }), early, 10700);
  assert.equal(positionOf(settled, 11700), 1700);
});

test('opening the overlay mid-song uses the reported position', function () {
  assert.equal(positionOf(takeState(song('One'), { running: false }, 3000), 3000), 62000);
});

test('a player without a clock is timed from when the song started, minus pauses', function () {
  const bare = { position: 0, duration: 0, updated: -1 };
  const started = takeState(song('One', bare), { running: false }, 1000);
  const paused = takeState(song('One', Object.assign({ playing: false }, bare)), started, 6000);
  const resumed = takeState(song('One', bare), paused, 60000);
  assert.equal(positionOf(paused, 50000), 5000);
  assert.equal(positionOf(resumed, 62000), 7000);
});
