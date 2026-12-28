// layer-source.test.cjs: Tests of the assertion evidence.
//
// Description:
// Verifies the evidence collected from test source for layer suggestions.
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
const fs = require('node:fs');
const path = require('node:path');
const { inspectSource, isLayerMatcher, isLayerSignal } = require('../lib/inspect-source.cjs');
const { scan } = require('../lib/project.cjs');

const rows = text => inspectSource(text, 'e2e/shop.spec.ts', { layers: true }).assertions;

test('assertion locations and context are scoped to each test callback, including static fixture aliases', () => {
  const source = `import { test as base, expect as check } from './fixtures';
const testCase = base.extend({});
check(0).toBe(0);
testCase.beforeEach(() => check(1).toBe(1));
testCase('one', async ({page}) => {
  await page.goto('/private');
  await page.getByRole('button').click();
  const label = page.getByTestId('orderStatus');
  await check.soft(label).not.toBeHidden();
  check(1 + 1).toBe(2);
});
testCase('two', () => check(calculateTotal()).toBe(1234));`;
  assert.equal(Object.hasOwn(inspectSource(source, 'a.ts'), 'assertions'), false);
  const [visibility, sum, other] = rows(source);
  assert.equal(rows(source).length, 3);
  assert.equal(visibility.matcher, 'toBeHidden');
  assert.equal(visibility.line, 9);
  assert.equal(visibility.column, 9);
  assert.equal(visibility.file, 'e2e/shop.spec.ts');
  assert.deepEqual(new Set(visibility.signals), new Set([
    'navigation','click','dom','order','status','negated','visibility',
  ]));
  assert.deepEqual(sum.signals, ['navigation','click','calculation']);
  assert.deepEqual(new Set(other.signals), new Set(['calculation','total']));
});

test('accepts namespaced expect and avoids exporting identifiers, values, selectors or custom matcher names', () => {
  const input = `import * as pw from '@playwright/test';
const checkPage = async ({page}) => {
  await page.fill('#PRIVATE_SELECTOR', 'PRIVATE_PASSWORD');
  const PRIVATE_ALIAS = page.getByTestId('PRIVATE_FIELD');
  await pw.expect(PRIVATE_ALIAS, 'PRIVATE_MESSAGE').toHaveValue('PRIVATE_VALUE');
  pw.expect.poll(() => PRIVATE_ALIAS.isVisible()).toContainPRIVATE('PRIVATE_DATA');
  verify('PRIVATE_HINT', privateExpected, privateActual);
};
pw.test('PRIVATE_TEST', checkPage);`;
  const found = rows(input);
  assert.deepEqual(found.map(r => r.matcher), ['toHaveValue','other']);
  assert.ok(found[0].signals.includes('input'));
  assert.ok(found.every(r => r.signals.includes('dom') && r.signals.includes('fill')));
  assert.ok(found.every(r => isLayerMatcher(r.matcher) && r.signals.every(isLayerSignal)));
  assert.ok(!isLayerMatcher('__proto__') && !isLayerSignal('toString'));
  assert.doesNotMatch(JSON.stringify(found), /private/i);
});

test('propagates HTTP evidence to local response values without tagging subsequent UI assertions as HTTP results', () => {
  const input = `test('buy', async ({page,request}) => {
    const r = await request.get('/secret');
    const {orders} = await r.json();
    expect(orders).toHaveLength(1);
    await test.step('details', async () => {
      await expect(page).toHaveURL('/order');
    });
  });`;
  const [count,url] = rows(input);
  assert.deepEqual(new Set(count.signals), new Set(['request','order','http','count']));
  assert.deepEqual(new Set(url.signals), new Set(['request','dom','url']));
});

test('project scan only adds assertions when enabled and recognizes data-driven checkout checks', t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pw-layers-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.copyFileSync(path.resolve(__dirname, '../tests/checkout.spec.cjs'), path.join(root, 'checkout.spec.cjs'));
  fs.writeFileSync(path.join(root, 'a.test.js'), "import {test,expect} from 'vitest'; test('math',()=>expect(1).toBe(1));");
  const normal = scan(root);
  assert.equal(Object.hasOwn(normal, 'assertions'), false);
  const {assertions, ...rest} = scan(root, {layers:true});
  assert.deepEqual(rest, normal);
  assert.ok(assertions.every(r => r.file === 'checkout.spec.cjs' && r.signals.includes('parameterized')));
  const totals = assertions.filter(r => r.matcher === 'CHECK_TOTAL');
  assert.equal(totals.length, 1);
  for (const signal of ['total','dom','select','fill','click']) assert.ok(totals[0].signals.includes(signal));
  assert.ok(!assertions.some(r => r.matcher === 'CHECK_CART'), 'helper function outside the test callback');
});

test('named test callback keeps HTTP origins for elements in a response loop', () => {
  const found = rows(`
    async function purchase({ request }) {
      const response = await request.post('/order');
      const { orders } = await response.json();
      for (const order of orders) expect(order.total).toBe(42);
    }
    test('buy', purchase);
  `);
  assert.equal(found.length, 1);
  assert.deepEqual(new Set(found[0].signals), new Set(['order', 'total', 'request', 'http']));
});
