// Reports what Spotify is playing on a Mac, and passes on commands, by asking the
// Spotify app itself. This is JavaScript for Automation, run by osascript rather
// than Node. index.js starts it in one of two ways:
//   mac.js watch <pid>        one JSON object per line, until that process is gone
//   mac.js <action> [value]   does one thing; fails if Spotify did not accept it
ObjC.import('Foundation');
ObjC.import('unistd');

const NOT_ALLOWED = -1743; // the user has not let this app control Spotify
const DRIFT_MS = 150;

function send(message) {
  const line = $(JSON.stringify(message) + '\n').dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(line);
}

// Null if Spotify is closed or not installed. Asking this never opens it.
function findSpotify() {
  try {
    const app = Application('com.spotify.client');
    return app.running() ? app : null;
  } catch (e) {
    return null;
  }
}

function readState() {
  const spotify = findSpotify();
  if (!spotify) return { type: 'state', running: false };
  try {
    const playing = spotify.playerState();
    if (playing === 'stopped') return { type: 'state', running: false };
    const track = spotify.currentTrack;
    return {
      type: 'state',
      running: true,
      uri: String(track.id() || ''),
      title: String(track.name() || ''),
      artist: String(track.artist() || ''),
      album: String(track.album() || ''),
      cover: String(track.artworkUrl() || ''),
      duration: Math.round(track.duration()),
      playing: playing === 'playing',
      position: Math.round(spotify.playerPosition() * 1000),
      updated: Date.now()
    };
  } catch (e) {
    // Anything else is Spotify closing or changing songs mid-read; the next look sorts it out.
    return e.errorNumber === NOT_ALLOWED ? { type: 'state', running: false, blocked: true } : null;
  }
}

// Whether the listener could not have worked this state out from the last one.
function isNews(next, last) {
  const about = function (s) { return JSON.stringify([s.running, s.blocked, s.uri, s.title, s.playing, s.duration, s.cover]); };
  if (about(next) !== about(last)) return true;
  if (!next.running) return false;
  const expected = last.position + (last.playing ? next.updated - last.updated : 0);
  return Math.abs(next.position - expected) > DRIFT_MS;
}

function watch(parent) {
  let last = { type: 'state', running: false };
  send(last); // before Spotify is asked, as macOS may hold that up to get permission
  while ($.getppid() === parent) {
    const next = readState();
    if (next && isNews(next, last)) {
      send(next);
      last = next;
    }
    delay(0.4);
  }
}

function act(action, value) {
  const spotify = findSpotify();
  if (!spotify) throw new Error('Spotify is not open');
  if (action === 'play') spotify.play();
  else if (action === 'pause') spotify.pause();
  else if (action === 'next') spotify.nextTrack();
  else if (action === 'previous') spotify.previousTrack();
  else if (action === 'seek') spotify.playerPosition = Number(value) / 1000;
  else throw new Error('Unknown action');
}

function run(argv) {
  if (argv[0] === 'watch') watch(Number(argv[1]));
  else act(argv[0], argv[1]);
}
