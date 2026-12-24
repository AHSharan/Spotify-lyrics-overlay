// The local server against a pretend Spotify. Nothing here leaves the computer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const media = require('../src/media');
const KEY = 'test-key';
const CLIENT_ID = '0123456789abcdef0123456789abcdef';
const PLAYING_HERE = { source: 'desktop', item: { name: 'Local' } };
let local = null;
let blocked = false;
Object.assign(media, {
  start: async function () { return true; },
  isAvailable: function () { return true; },
  isBlocked: function () { return blocked; },
  current: function () { return local; },
  command: async function () { return false; }
});
const server = require('../src/server.js');

const realFetch = global.fetch;
let spotify = null; // (url, options) => Response
let calls = [];
let opened = [];
let origin = '';
let dir = '';
let running = null;

const json = function (body, status, headers) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: headers });
};
const pause = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };
const tokensFile = function () { return path.join(dir, 'tokens.json'); };
const savedToken = function () {
  return fs.existsSync(tokensFile()) ? JSON.parse(fs.readFileSync(tokensFile(), 'utf8')).refresh_token : null;
};
const ask = function (address, method, headers, body) {
  return realFetch(origin + address, {
    method: method || 'GET',
    headers: Object.assign({ 'x-overlay-key': KEY, 'content-type': 'application/json' }, headers),
    body: body && JSON.stringify(body)
  });
};

test.before(async function () {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-test-'));
  global.fetch = async function (url, options) {
    calls.push(new URL(url).host);
    return spotify(new URL(url), options);
  };
  const started = await server.start({
    userDataDir: dir,
    openExternal: function (url) { opened.push(url); },
    key: KEY,
    ports: [0]
  });
  running = started.server;
  origin = 'http://127.0.0.1:' + started.port;
});

test.after(function () {
  global.fetch = realFetch;
  running.closeAllConnections();
  running.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Signed in, with an access token that has to be fetched first.
test.beforeEach(async function () {
  spotify = function () { return json({}); };
  await ask('/logout', 'POST');
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ clientId: CLIENT_ID }));
  fs.writeFileSync(tokensFile(), JSON.stringify({ refresh_token: 'first' }));
  calls = [];
  opened = [];
  local = null;
});

test('only the overlay can use the server', async function () {
  for (const [address, method] of [['/api/current'], ['/api/config'], ['/login', 'POST'], ['/logout', 'POST']]) {
    assert.equal((await ask(address, method, { 'x-overlay-key': '' })).status, 403, address);
  }
  assert.equal(savedToken(), 'first');
  assert.equal(opened.length, 0);
  assert.equal((await ask('/api/config')).status, 200);
});

test('a website posing as this address is refused', async function () {
  const http = require('http');
  const status = await new Promise(function (resolve) {
    http.get(origin + '/api/config', { headers: { host: 'evil.example', 'x-overlay-key': KEY } }, function (r) {
      r.resume();
      resolve(r.statusCode);
    });
  });
  assert.equal(status, 403);
});

test('requests at the same moment share one refresh', async function () {
  const used = [];
  spotify = async function (url, options) {
    if (url.host !== 'accounts.spotify.com') return url.pathname.endsWith('/pause') ? new Response(null, { status: 204 }) : json({ item: null });
    const token = options.body.get('refresh_token');
    used.push(token);
    await pause(60);
    return used.length > 1 ? json({ error: 'invalid_grant' }, 400) : json({ access_token: 'a', refresh_token: 'second' });
  };
  const answers = await Promise.all([ask('/api/current'), ask('/api/player', 'POST', {}, { action: 'pause' }), ask('/api/current')]);
  assert.deepEqual(answers.map(function (r) { return r.status; }), [200, 200, 200]);
  assert.deepEqual(used, ['first']);
  assert.equal(savedToken(), 'second');
});

test('disconnecting during a refresh stays disconnected', async function () {
  spotify = async function () {
    await pause(80);
    return json({ access_token: 'a', refresh_token: 'second' });
  };
  const poll = ask('/api/current');
  await pause(30);
  await ask('/logout', 'POST');
  assert.equal((await poll).status, 204);
  assert.equal(savedToken(), null);
});

test('an expired sign-in is dropped, a failed refresh is not', async function () {
  spotify = function () { return json({ error: 'server_error' }, 500); };
  assert.equal((await ask('/api/current')).status, 502);
  assert.equal(savedToken(), 'first');

  await ask('/logout', 'POST');
  fs.writeFileSync(tokensFile(), JSON.stringify({ refresh_token: 'first' }));
  spotify = function () { return json({ error: 'invalid_grant' }, 400); };
  assert.equal((await ask('/api/current')).status, 204);
  assert.equal(savedToken(), null);
});

test('Spotify is left alone for as long as it asks', async function () {
  local = PLAYING_HERE;
  spotify = function (url) {
    return url.host === 'accounts.spotify.com' ? json({ access_token: 'a' }) : json({}, 429, { 'retry-after': '1' });
  };
  for (let i = 0; i < 5; i++) assert.deepEqual(await (await ask('/api/current')).json(), PLAYING_HERE);
  assert.deepEqual(calls, ['accounts.spotify.com', 'api.spotify.com']);

  await pause(1100);
  spotify = function () { return json({ item: { name: 'Online' } }); };
  assert.equal((await (await ask('/api/current')).json()).item.name, 'Online');
});

test('a Mac that keeps Spotify from the overlay is told apart from nothing playing', async function () {
  await ask('/logout', 'POST');
  assert.equal((await ask('/api/current')).status, 204);
  blocked = true;
  assert.equal((await ask('/api/current')).status, 423);
  blocked = false;
});

test('logging in needs the state it was started with', async function () {
  spotify = function () { return json({ access_token: 'a', refresh_token: 'new' }); };
  await ask('/login', 'POST');
  const address = new URL(opened[0]);
  assert.equal(address.host, 'accounts.spotify.com');

  const anonymous = { 'x-overlay-key': '' }; // the browser has no key
  await ask('/callback?code=x&state=wrong', 'GET', anonymous);
  await ask('/callback?code=x', 'GET', anonymous);
  assert.equal(calls.length, 0);
  assert.equal(savedToken(), 'first');

  await ask('/callback?code=x&state=' + address.searchParams.get('state'), 'GET', anonymous);
  assert.equal(savedToken(), 'new');
});

test('a new Client ID drops the old sign-in, the same one keeps it', async function () {
  await ask('/api/config', 'POST', {}, { clientId: CLIENT_ID });
  assert.equal(savedToken(), 'first');
  await ask('/api/config', 'POST', {}, { clientId: CLIENT_ID.replace('0', 'f') });
  assert.equal(savedToken(), null);
});
