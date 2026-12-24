const test = require('node:test');
const assert = require('node:assert');
const { isNewer, findUpdate } = require('../src/updates.js');

const HOUR = 60 * 60 * 1000;

test('versions are compared as numbers', function () {
  assert.equal(isNewer('1.10.0', '1.9.3'), true);
  assert.equal(isNewer('v2.0.0', '1.9.3'), true);
  assert.equal(isNewer('1.4.0', '1.4.0'), false);
  assert.equal(isNewer('1.3.9', '1.4.0'), false);
  ['', undefined, 'nightly', '1.5', '1.5.0-beta'].forEach(function (odd) {
    assert.equal(isNewer(odd, '1.4.0'), false);
  });
});

test('GitHub is asked at most once a day, and a failure is not remembered', async function (t) {
  let asked = 0;
  let online = false;
  t.mock.method(global, 'fetch', async function () {
    asked += 1;
    if (!online) throw new Error('offline');
    return new Response(JSON.stringify({ tag_name: 'v1.5.0' }));
  });
  let saved = null;
  const look = function (now) { return findUpdate('1.4.0', saved, function (s) { saved = s; }, now); };

  assert.equal(await look(1000), null);
  assert.equal(saved, null);
  online = true;
  assert.equal(await look(2000), '1.5.0');
  assert.equal(await look(2000 + 23 * HOUR), '1.5.0');
  assert.equal(asked, 2);
  await look(2000 + 25 * HOUR);
  assert.equal(asked, 3);
});
