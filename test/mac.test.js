// Runs src/media/mac.js against a pretend Spotify, so its logic is tested on any system.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../src/media/mac.js'), 'utf8');
const PARENT = 42;

// Each step changes the pretend Spotify before the script looks again; the parent
// process is gone once they run out.
function watch(app, steps) {
  const lines = [];
  const clock = { now: 1000000 };
  const $ = function (text) {
    return { dataUsingEncoding: function () { return text; } };
  };
  $.NSFileHandle = {
    fileHandleWithStandardOutput: { writeData: function (text) { lines.push(JSON.parse(text)); } }
  };
  $.getppid = function () { return steps.length ? PARENT : 1; };
  const context = vm.createContext({
    $: $,
    ObjC: { import: function () {} },
    Application: function () { return app; },
    Date: { now: function () { return clock.now; } },
    delay: function () { steps.shift()(clock); }
  });
  vm.runInContext(code, context);
  vm.runInContext('run', context)(['watch', String(PARENT)]);
  return lines;
}

function spotify() {
  const song = { id: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', name: 'One', artist: 'A', album: 'B', artworkUrl: 'https://i.scdn.co/image/a', duration: 200000 };
  const app = { state: 'playing', at: 60, song: song, done: [] };
  app.running = function () { return true; };
  app.playerState = function () { return app.state; };
  app.playerPosition = function () { return app.at; };
  app.currentTrack = {};
  Object.keys(song).forEach(function (key) { app.currentTrack[key] = function () { return app.song[key]; }; });
  return app;
}

test('reports the song, in milliseconds', function () {
  const lines = watch(spotify(), [function () {}]);
  assert.equal(lines[0].running, false); // sent before Spotify is asked
  assert.equal(lines[1].title, 'One');
  assert.equal(lines[1].position, 60000);
  assert.equal(lines[1].duration, 200000);
  assert.equal(lines[1].playing, true);
});

test('stays silent while the song simply plays on', function () {
  const app = spotify();
  const second = function (clock) { clock.now += 1000; app.at += 1; };
  assert.equal(watch(app, [second, second, second]).length, 2);
});

test('reports jumps, pauses and new songs', function () {
  const app = spotify();
  const lines = watch(app, [
    function () { app.at = 120; },
    function () { app.state = 'paused'; },
    function () { app.song = Object.assign({}, app.song, { name: 'Two' }); },
    function () {}
  ]);
  assert.deepEqual(lines.slice(2).map(function (l) { return [l.title, l.position, l.playing]; }), [
    ['One', 120000, true],
    ['One', 120000, false],
    ['Two', 120000, false]
  ]);
});

test('says when macOS does not allow it, and carries on through other errors', function () {
  const app = spotify();
  const playerState = app.playerState;
  const fail = function (number) {
    return function () { app.playerState = function () { throw Object.assign(new Error(), { errorNumber: number }); }; };
  };
  const lines = watch(app, [fail(-600), fail(-1743), function () { app.playerState = playerState; }, function () {}]);
  assert.deepEqual(lines.map(function (l) { return [l.running, l.blocked === true]; }), [
    [false, false], [true, false], [false, true], [true, false]
  ]);
});

test('Spotify closed counts as nothing playing', function () {
  const app = spotify();
  const lines = watch(app, [function () { app.running = function () { return false; }; }, function () {}]);
  assert.equal(lines.at(-1).running, false);
});
