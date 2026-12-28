// http.test.cjs: Tests of the sample shop server.
//
// Description:
// Verifies state snapshots, restores, and the rejection of invalid requests.
//
// Usage:
// npm run check
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.0 2026-12-28
//      Initial release.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('../app/server.cjs');

async function start(t) {
  const server = createServer({ bug: 'none', latencyMs: 0 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseURL = 'http://127.0.0.1:' + server.address().port;

  return function client() {
    let cookie = '';
    return async (path, body, status = 200) => {
      const response = await fetch(baseURL + path, {
        method: path === '/state' ? 'GET' : 'POST',
        headers: { cookie },
        body,
        redirect: 'manual',
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      assert.equal(response.status, status, path);
      if (response.headers.get('content-type')?.startsWith('application/json')) return response.json();
      return response.text();
    };
  };
}

async function prepare(client) {
  await client('/login');
  await client('/cart');
  await client('/address', undefined, 303);
  return JSON.stringify(await client('/snapshot'));
}

test('orders, original state, and saved state of members restored in parallel stay independent', async t => {
  const client = await start(t);
  const [source, a, b, untouched, later] = Array.from({ length: 5 }, client);
  const snapshot = await prepare(source);
  const initial = await source('/state');
  assert.deepEqual(initial, {
    member: 'demo', quantity: 1, address: 'Abiko', orders: [], stage: 'checkout',
  });
  await Promise.all([a, b, untouched].map(request => request('/restore', snapshot)));
  await Promise.all([
    a('/order', 'qty=2&code=SAVE200&payment=card'),
    b('/order', 'qty=1&payment=cod'),
  ]);
  assert.deepEqual((await a('/state')).orders, [{ total: 1800 }]);
  assert.deepEqual((await b('/state')).orders, [{ total: 1400 }]);
  assert.deepEqual(await untouched('/state'), initial);
  assert.deepEqual(await source('/state'), initial);
  await source('/order', 'qty=1&payment=card');
  await later('/restore', snapshot);
  assert.deepEqual(await later('/state'), initial);
  const html = await later('/order', 'qty=2&code=SAVE200&payment=decline');
  assert.match(html, /data-testid="total">1800</);
  assert.deepEqual((await later('/state')).orders, []);
});

test('rejects a wrong stage, a restore onto a member, an invalid key, and a key from another server', async t => {
  const client = await start(t);
  const shopper = client();
  await shopper('/login');
  await shopper('/snapshot', undefined, 409);
  await shopper('/order', 'qty=1&payment=card', 409);
  const snapshot = await prepare(client());
  await shopper('/restore', snapshot, 409);
  const guest = client();
  await guest('/restore', '{', 400);
  await guest('/restore', '{"key":"absent"}', 404);
  await guest('/restore', snapshot);
  await guest('/order', 'qty=0&payment=card', 400);
  await guest('/order', 'qty=1&payment=card');
  await guest('/snapshot', undefined, 409);
  await guest('/order', 'qty=1&payment=card', 409);
  assert.deepEqual((await guest('/state')).orders, [{ total: 1300 }]);
  const other = await start(t);
  await other()('/restore', snapshot, 404);
});

test('rejects an unknown fault, multiple faults, and a negative latency', () => {
  assert.throws(() => createServer({ bug: 'cart,shipping' }), /BUG/);
  assert.throws(() => createServer({ latencyMs: -1, bug: 'none' }), /LATENCY_MS/);
});
