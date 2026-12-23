// What Spotify's desktop app is playing, without an account. It is the backup for
// anyone who has not connected one, so the overlay works right after installing.
// Each system has its own helper: windows.ps1 asks Windows, mac.js asks Spotify.
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const readline = require('readline');

// Other programs cannot open a file inside the packaged app's archive.
function script(name) {
  return path.join(__dirname, name).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

const HELPERS = {
  win32: {
    program: 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script('windows.ps1')],
    command: commandByLine
  },
  darwin: {
    program: '/usr/bin/osascript',
    args: ['-l', 'JavaScript', script('mac.js'), 'watch', String(process.pid)],
    command: commandByProcess
  }
};
const helper = HELPERS[process.platform];

const COMMAND_TIMEOUT_MS = 5000;
const START_TIMEOUT_MS = 8000;
const MAX_RESTARTS = 3;

let child = null;
let stopped = false;
let restarts = 0;
let available = null; // null until known
let announce = null;
let ready = null;

let state = { running: false };
let cover = null; // { song, id, bytes }
let nextId = 1;
const waiting = new Map();

function songKey(s) {
  return s.running ? [s.title, s.artist, s.album].join('|') : '';
}

// Windows can name the new song before it resets the clock, and some players share
// no clock at all. Then the time the song has been seen playing stands in for it.
function takeState(next, previous, now) {
  const newSong = songKey(next) !== songKey(previous);
  const sameClock = next.updated === previous.updated && next.position === previous.position;
  const stale = next.running && previous.running && sameClock && (newSong || previous.stale === true);
  const heard = newSong ? 0 : (previous.heard || 0) + (previous.playing ? now - previous.at : 0);
  return Object.assign({}, next, {
    stale: Boolean(stale) || !(next.updated > 0),
    heard: heard,
    at: now
  });
}

function positionOf(s, now) {
  const position = s.stale
    ? s.heard + (s.playing ? now - s.at : 0)
    : s.position + (s.playing ? Math.max(0, now - s.updated) : 0);
  return Math.max(0, s.duration ? Math.min(position, s.duration) : position);
}

function settle(value) {
  available = value;
  if (announce) announce(value);
  announce = null;
}

function onLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch (e) {
    return;
  }
  if (message.type === 'state') {
    state = takeState(message, state, Date.now());
    restarts = 0;
    if (available !== true) settle(true);
  } else if (message.type === 'cover') {
    const bytes = Buffer.from(message.data, 'base64');
    cover = {
      song: message.song,
      id: crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 16),
      bytes: bytes
    };
  } else if (message.type === 'done' && waiting.has(message.id)) {
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  }
}

function launch() {
  child = spawn(helper.program, helper.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  readline.createInterface({ input: child.stdout }).on('line', onLine);
  let problem = '';
  child.stderr.on('data', function (d) { problem = (problem + d).slice(-500); });
  child.stdin.on('error', function () {}); // it is on its way out; 'close' follows
  child.on('error', function (e) { problem = e.message; ended(); });
  child.on('close', ended);

  let over = false;
  function ended() {
    if (over) return;
    over = true;
    child = null;
    state = { running: false };
    waiting.forEach(function (answer) { answer({ ok: false }); });
    waiting.clear();
    if (stopped) return;
    if (problem) console.warn('media helper stopped:', problem.trim());
    if ((restarts += 1) > MAX_RESTARTS) return settle(false);
    setTimeout(function () { if (!stopped) launch(); }, 500 * restarts);
  }
}

// Resolves to whether this computer can tell us what Spotify plays.
function start() {
  if (ready) return ready;
  ready = new Promise(function (resolve) { announce = resolve; });
  if (!helper) settle(false);
  else {
    launch();
    setTimeout(function () { if (available === null) settle(false); }, START_TIMEOUT_MS).unref();
  }
  return ready;
}

function stop() {
  stopped = true;
  if (!child) return;
  child.stdin.end(); // windows.ps1 exits when its input closes
  if (process.platform === 'darwin') child.kill();
}

// The same shape Spotify's own API answers with, or null if the
// app is not open.
function current(coverBase) {
  const now = Date.now();
  if (!state.running || !state.title) return null;
  let images = [];
  if (state.cover) images = [{ url: state.cover.replace(/^http:/, 'https:'), width: 640 }];
  else if (cover && cover.song === songKey(state)) images = [{ url: coverBase + cover.id, width: 300 }];
  // Only the Mac helper knows Spotify's own id for the song.
  const [, type, id] = /^spotify:(track|episode):([A-Za-z0-9]{22})$/.exec(state.uri || '') || [];
  return {
    source: 'desktop',
    is_playing: state.playing,
    progress_ms: Math.round(positionOf(state, now)),
    currently_playing_type: type || 'track',
    item: {
      id: id || 'desktop:' + songKey(state),
      type: type || 'track',
      name: state.title,
      // Joining these again gives back the original, even for "Tyler, The Creator".
      artists: (state.artist || 'Unknown artist').split(', ').map(function (name) { return { name: name }; }),
      duration_ms: state.duration,
      album: { name: state.album, images: images }
    }
  };
}

function coverBytes(id) {
  return cover && cover.id === id ? cover.bytes : null;
}

// Resolves to whether Spotify accepted it.
function command(action, value) {
  if (!child || !state.running) return Promise.resolve(false);
  return helper.command(action, value);
}

function commandByLine(action, value) {
  const id = nextId;
  nextId += 1;
  return new Promise(function (resolve) {
    const timer = setTimeout(function () { waiting.delete(id); resolve(false); }, COMMAND_TIMEOUT_MS);
    waiting.set(id, function (answer) {
      clearTimeout(timer);
      resolve(Boolean(answer.ok));
    });
    child.stdin.write(id + ' ' + action + (value === undefined ? '' : ' ' + value) + '\n');
  });
}

// osascript cannot listen while it watches, so each command gets one of its own.
function commandByProcess(action, value) {
  const args = ['-l', 'JavaScript', script('mac.js'), action];
  if (value !== undefined) args.push(String(value));
  return new Promise(function (resolve) {
    execFile(helper.program, args, { timeout: COMMAND_TIMEOUT_MS }, function (error) { resolve(!error); });
  });
}

module.exports = {
  start: start,
  stop: stop,
  current: current,
  command: command,
  coverBytes: coverBytes,
  isAvailable: function () { return available === true; },
  // macOS asks whether this app may control Spotify, and the answer was no.
  isBlocked: function () { return state.blocked === true; },
  takeState: takeState,
  positionOf: positionOf
};
