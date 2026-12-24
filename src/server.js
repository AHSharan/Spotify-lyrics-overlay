// Express server: playback and lyrics endpoints. A connected Spotify account (PKCE
// OAuth) comes first, as it follows every device; the Spotify app on this computer is
// the backup without one.
// Exports start({ userDataDir, openExternal, key }) — does NOT listen at import time.
require('dotenv').config(); // developer convenience only; absent in a packaged app
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { findLyrics } = require('./lyrics.js');
const media = require('./media');
const { findUpdate } = require('./updates.js');
const { version } = require('../package.json');

const PORT_CANDIDATES = [8888, 8889, 8890];
// Without additional_types, Spotify reports a podcast as playing but leaves out what it is.
const CURRENTLY_PLAYING =
  'https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode';
const CONTROL_SCOPE = 'user-modify-playback-state'; // jumping, play/pause and skipping
const SCOPES = 'user-read-playback-state user-read-currently-playing ' + CONTROL_SCOPE;

let paths = null; // { config, tokens, lyricsCache }
let activePort = null;
let openExternal = null;
let key = null; // sent with every request from the overlay, so nothing else can give orders

// in-memory session state
let access_token = null;
let token_expires_at = 0;
let granted_scopes = null; // null until Spotify says; logins from 1.1.0 lack CONTROL_SCOPE
let pending_login = null; // { verifier, state } while the browser is open
let refreshing = null;
let spotify_retry_at = 0; // Spotify asked for a pause, or is not well

// ---------- persistence (userData, never the repo folder) ----------

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function getClientId() {
  const stored = readJson(paths.config, {}).clientId;
  if (stored) return stored;
  // .env pre-fills during development but is no longer required.
  return process.env.SPOTIPY_CLIENT_ID || null;
}

function setClientId(clientId) {
  const cfg = readJson(paths.config, {});
  // A sign-in only works with the Client ID it was made with.
  if (cfg.clientId !== clientId) clearTokens();
  cfg.clientId = clientId;
  writeJson(paths.config, cfg);
}

function getRefreshToken() {
  return readJson(paths.tokens, {}).refresh_token || null;
}

function setRefreshToken(token) {
  if (!token) return;
  writeJson(paths.tokens, { refresh_token: token });
}

function clearTokens() {
  access_token = null;
  token_expires_at = 0;
  granted_scopes = null;
  pending_login = null;
  spotify_retry_at = 0;
  try {
    fs.rmSync(paths.tokens, { force: true });
  } catch (e) {
    /* nothing to remove */
  }
}

function redirectUri() {
  return 'http://127.0.0.1:' + activePort + '/callback';
}

// ---------- PKCE ----------

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeVerifier() {
  return base64url(crypto.randomBytes(48));
}

function challengeFor(verifier) {
  return base64url(crypto.createHash('sha256').update(verifier).digest());
}

// ---------- token handling ----------

function applyTokenResponse(j) {
  access_token = j.access_token;
  token_expires_at = Date.now() + (j.expires_in || 3600) * 1000 - 30000; // refresh 30s early
  if (j.scope) granted_scopes = j.scope.split(' ');
  if (j.refresh_token) setRefreshToken(j.refresh_token); // Spotify rotates these under PKCE
}

// Spotify can replace the refresh token each time, which makes the old one useless.
// Two refreshes at once would then sign the user out, so everyone shares one.
function refreshIfNeeded() {
  if (access_token && Date.now() < token_expires_at) return Promise.resolve();
  if (!refreshing) refreshing = refresh().finally(function () { refreshing = null; });
  return refreshing;
}

async function refresh() {
  const refresh_token = getRefreshToken();
  const clientId = getClientId();
  if (!refresh_token || !clientId) return;

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refresh_token,
    client_id: clientId
  });

  try {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body,
      signal: AbortSignal.timeout(8000)
    });
    const j = await r.json();
    // Disconnected, or signed in anew, while this was on its way.
    if (getRefreshToken() !== refresh_token) return;
    if (j.access_token) {
      applyTokenResponse(j);
    } else if (j.error === 'invalid_grant') {
      // revoked or expired — force a fresh login rather than retrying forever
      clearTokens();
    }
  } catch (e) {
    console.error('token refresh failed:', e.message);
  }
}

// Remembers how long to leave Spotify alone after it refused or failed.
function pauseSpotify(response) {
  const asked = response && Number(response.headers.get('retry-after'));
  const status = response ? response.status : 0;
  const seconds = status === 429 ? asked || 30 : status === 403 ? 60 : 5;
  spotify_retry_at = Date.now() + seconds * 1000;
}

// ---------- lyrics ----------

function safeName(s) {
  return s.replace(/[\\/:*?"<>|]+/g, '_');
}

// Plain-text answers are rechecked now and then, in case timed lyrics have appeared.
const PLAIN_RECHECK_MS = 14 * 24 * 60 * 60 * 1000;

function lyricsCacheFile(query) {
  // Length is part of the key: the live cut of a song needs its own timings.
  const key = JSON.stringify([query.artists, query.track, Math.round(query.durationS)]);
  return path.join(paths.lyricsCache, crypto.createHash('sha1').update(key).digest('hex') + '.json');
}

function readLyricsCache(file) {
  const hit = readJson(file, null);
  if (!hit || !hit.result) return null;
  const settled = hit.result.synced || hit.result.instrumental;
  return settled || Date.now() - hit.savedAt < PLAIN_RECHECK_MS ? hit.result : null;
}

// Versions up to 1.1.0 cached plain text as "Artist--Track.txt".
function readLegacyLyrics(query) {
  const name = safeName(query.artists.join(', ')) + '--' + safeName(query.track) + '.txt';
  try {
    return fs.readFileSync(path.join(paths.lyricsCache, name), 'utf8').trim() || null;
  } catch (e) {
    return null;
  }
}

// ---------- html ----------

// Callback pages echo values from the URL and from Spotify, so escape them.
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function (c) {
    return '&#' + c.charCodeAt(0) + ';';
  });
}

// ---------- routes ----------

function buildApp() {
  const app = express();

  // Any website can send requests to this address, and a trick with DNS even lets one
  // read the answers. Only the overlay has the key; the browser needs just /callback.
  app.use(function (req, res, next) {
    const open = req.path === '/callback' || req.path.startsWith('/api/cover/');
    if (req.headers.host !== '127.0.0.1:' + activePort) return res.status(403).end();
    if (!open && req.headers['x-overlay-key'] !== key) return res.status(403).end();
    next();
  });
  app.use(express.json());

  // First-run state for the renderer.
  app.get('/api/config', async function (req, res) {
    await media.start();
    res.json({
      hasClientId: Boolean(getClientId()),
      loggedIn: Boolean(getRefreshToken()),
      needsLogin: !media.isAvailable(),
      redirectUri: redirectUri(),
      port: activePort
    });
  });

  app.post('/api/config', function (req, res) {
    const clientId = ((req.body && req.body.clientId) || '').trim();
    if (!/^[0-9a-f]{32}$/i.test(clientId)) {
      return res
        .status(400)
        .json({ error: 'That does not look like a Spotify Client ID (32 hex characters).' });
    }
    setClientId(clientId);
    res.json({ ok: true });
  });

  app.post('/login', function (req, res) {
    const clientId = getClientId();
    if (!clientId) return res.status(400).json({ error: 'No Client ID configured' });

    pending_login = { verifier: makeVerifier(), state: makeVerifier() };
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      scope: SCOPES,
      redirect_uri: redirectUri(),
      code_challenge_method: 'S256',
      code_challenge: challengeFor(pending_login.verifier),
      state: pending_login.state
    });
    openExternal('https://accounts.spotify.com/authorize?' + params.toString());
    res.json({ ok: true });
  });

  app.get('/callback', async function (req, res) {
    const code = req.query.code;
    const error = req.query.error;

    const login = pending_login;

    if (!login || req.query.state !== login.state) {
      return res.send('<h3>No login in progress — click Connect in the overlay again.</h3>');
    }
    pending_login = null;
    if (error) return res.send('<h3>Spotify returned an error: ' + escapeHtml(error) + '</h3>');
    if (!code) return res.send('<h3>No code in callback</h3>');

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: redirectUri(),
      client_id: getClientId(),
      code_verifier: login.verifier
    });

    try {
      const r = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body,
        signal: AbortSignal.timeout(8000)
      });
      const j = await r.json();

      if (j.error) {
        return res.send(
          '<h3>Token error: ' + escapeHtml(j.error) + '</h3>' +
          '<p>' + escapeHtml(j.error_description || '') + '</p>' +
          '<p>Check that <code>' + redirectUri() + '</code> is registered as a Redirect URI in ' +
          'your Spotify app dashboard, character for character.</p>'
        );
      }

      applyTokenResponse(j);
      spotify_retry_at = 0;
      res.send('<html><body><h3>Logged in — you can close this tab.</h3></body></html>');
    } catch (e) {
      console.error(e);
      res.send('<h3>Auth exchange failed</h3>');
    }
  });

  // The newer version, or null.
  app.get('/api/update', async function (req, res) {
    const newer = await findUpdate(version, readJson(paths.update, null), function (found) {
      try {
        writeJson(paths.update, found);
      } catch (e) {
        /* it will be asked again */
      }
    }, Date.now());
    res.json({ version: newer });
  });

  app.post('/logout', function (req, res) {
    clearTokens();
    res.json({ ok: true });
  });

  let usingDesktop = false; // where the last answer came from, so commands follow it

  // Answers from the Spotify app here if it can; otherwise with the given status.
  function answerLocally(res, status, error) {
    const local = media.current('http://127.0.0.1:' + activePort + '/api/cover/');
    usingDesktop = Boolean(local);
    if (local) return res.json(local);
    // Nobody has to connect, so with Spotify closed there is simply nothing playing.
    const optional = media.isAvailable() && (status === 401 || status === 428);
    if (optional) return res.status(media.isBlocked() ? 423 : 204).end();
    res.status(status).json({ error: error });
  }

  app.get('/api/current', async function (req, res) {
    try {
      await media.start();
      if (!getClientId()) return answerLocally(res, 428, 'No Client ID configured');

      if (Date.now() < spotify_retry_at) return answerLocally(res, 502, 'Waiting for Spotify');

      await refreshIfNeeded();
      if (!access_token) {
        if (!getRefreshToken()) return answerLocally(res, 401, 'Not authorized');
        pauseSpotify(null); // still signed in, so it was Spotify that could not be reached
        return answerLocally(res, 502, 'Spotify could not be reached');
      }

      const r = await fetch(CURRENTLY_PLAYING, {
        headers: { Authorization: 'Bearer ' + access_token },
        signal: AbortSignal.timeout(8000)
      });

      if (r.status === 401) {
        access_token = null;
        return answerLocally(res, 401, 'Token rejected');
      }
      if (!r.ok) {
        pauseSpotify(r);
        return answerLocally(res, 502, 'Spotify returned ' + r.status);
      }

      usingDesktop = false;
      if (r.status === 204) return res.status(204).end(); // real 204: nothing playing
      res.json(await r.json());
    } catch (e) {
      console.error('current error', e.message);
      pauseSpotify(null);
      answerLocally(res, 502, 'Spotify could not be reached');
    }
  });

  // Sends one player command to Spotify. Failures carry a reason the overlay can
  // act on: login, premium, device or spotify.
  async function command(res, method, action) {
    const [name, position] = action.split('?position_ms=');
    if (usingDesktop) {
      const accepted = await media.command(name, position);
      return accepted ? res.json({ ok: true }) : res.status(502).json({ reason: 'spotify' });
    }

    const refused = await commandOnline(method, action);
    if (!refused) return res.json({ ok: true });
    // The app on this computer may still allow what the account's permissions do not.
    if (await media.command(name, position)) return res.json({ ok: true });
    res.status(refused === 'login' ? 403 : 502).json({ reason: refused });
  }

  // Resolves to why Spotify refused, or null if it did not.
  async function commandOnline(method, action) {
    try {
      await refreshIfNeeded();
      if (!access_token || (granted_scopes && !granted_scopes.includes(CONTROL_SCOPE))) {
        return 'login';
      }
      const r = await fetch('https://api.spotify.com/v1/me/player/' + action, {
        method: method,
        headers: { Authorization: 'Bearer ' + access_token },
        signal: AbortSignal.timeout(8000)
      });
      if (r.ok) return null;

      const detail = await r.text();
      if (r.status === 401 || /scope|permission/i.test(detail)) return 'login';
      if (/premium/i.test(detail)) return 'premium';
      return r.status === 404 ? 'device' : 'spotify';
    } catch (e) {
      console.error('player command failed:', action, e.message);
      return 'spotify';
    }
  }

  app.post('/api/seek', function (req, res) {
    const position = Math.round(Number(req.body && req.body.position_ms));
    if (!Number.isFinite(position) || position < 0) {
      return res.status(400).json({ reason: 'spotify' });
    }
    return command(res, 'PUT', 'seek?position_ms=' + position);
  });

  const PLAYER_ACTIONS = { play: 'PUT', pause: 'PUT', next: 'POST', previous: 'POST' };
  app.post('/api/player', function (req, res) {
    const action = String(req.body && req.body.action);
    if (!Object.hasOwn(PLAYER_ACTIONS, action)) return res.status(400).json({ reason: 'spotify' });
    return command(res, PLAYER_ACTIONS[action], action);
  });

  app.get('/api/cover/:id', function (req, res) {
    const bytes = media.coverBytes(req.params.id);
    if (!bytes) return res.status(404).end();
    res.set('Access-Control-Allow-Origin', '*'); // the page reads its colours
    res.set('Cache-Control', 'max-age=3600');
    res.type(bytes[0] === 0x89 ? 'png' : 'jpeg').send(bytes);
  });

  // 404 means the song has no lyrics; 503 means a source was down, so try again later.
  app.get('/api/lyrics', async function (req, res) {
    const query = {
      artists: [].concat(req.query.artist || []).map(String),
      track: String(req.query.track || ''),
      durationS: (Number(req.query.duration_ms) || 0) / 1000
    };
    if (!query.artists.length || !query.track) {
      return res.status(400).json({ error: 'artist and track are required' });
    }

    const cacheFile = lyricsCacheFile(query);
    const cached = readLyricsCache(cacheFile);
    if (cached) return res.json(cached);

    const found = await findLyrics(query, readLegacyLyrics(query));
    if (found.result) {
      if (found.complete) {
        try {
          writeJson(cacheFile, { savedAt: Date.now(), result: found.result });
        } catch (e) {
          /* cache is best-effort */
        }
      }
      return res.json(found.result);
    }

    if (!found.complete) return res.status(503).json({ error: 'Lyrics sources unreachable' });
    res.status(404).json({ error: 'Lyrics not found' });
  });

  return app;
}

// ---------- startup with port fallback ----------

function listenOn(app, port) {
  return new Promise(function (resolve, reject) {
    const server = app.listen(port, '127.0.0.1');
    server.once('listening', function () {
      resolve(server);
    });
    server.once('error', reject);
  });
}

async function start(options) {
  paths = {
    config: path.join(options.userDataDir, 'config.json'),
    tokens: path.join(options.userDataDir, 'tokens.json'),
    update: path.join(options.userDataDir, 'update.json'),
    lyricsCache: path.join(options.userDataDir, 'lyrics_cache')
  };
  openExternal = options.openExternal;
  key = options.key;
  media.start();

  const app = buildApp();
  let lastError = null;

  for (const port of options.ports || PORT_CANDIDATES) {
    try {
      const server = await listenOn(app, port);
      activePort = server.address().port;
      console.log('Server listening on http://127.0.0.1:' + activePort);

      if (port !== PORT_CANDIDATES[0]) {
        console.warn(
          'Port ' + PORT_CANDIDATES[0] + ' was busy, so this run uses ' + activePort + '. ' +
          'To connect Spotify, add "' + redirectUri() + '" as a Redirect URI in your Spotify app ' +
          'dashboard, or close whatever is using ' + PORT_CANDIDATES[0] + '.'
        );
      }
      return { server: server, port: activePort };
    } catch (e) {
      lastError = e;
      if (e.code !== 'EADDRINUSE') throw e;
    }
  }

  const err = new Error(
    'Ports ' + PORT_CANDIDATES.join(', ') + ' are all in use. A server from a previous ' +
    'crashed run is probably still alive — close it and try again.'
  );
  err.code = 'EADDRINUSE';
  err.cause = lastError;
  throw err;
}

module.exports = { start: start };
