// checkout.spec.cjs: Checkout tests of the sample shop.
//
// Description:
// Runs the twelve purchase cases with the slow, lean, and fork methods.
//
// Usage:
// npm run e2e
//
// Requirements:
// Node.js 22 or newer, the dependencies installed by npm ci, and Chromium.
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

const { test, expect } = require('../lib/test.cjs');
const cases = require('../cases.cjs');

// A missing element or a network error is reported separately from a value
// mismatch.
function compare(id, phase = 'case') {
  return (check, expected, actual) => {
    if (expected !== actual) {
      throw new Error('MISMATCH ' + JSON.stringify({ id, check, expected, actual, phase }));
    }
  };
}

async function verifyCheckout(page, verify) {
  await expect(page.getByTestId('checkout')).toBeVisible();
  await expect(page.getByTestId('member')).toHaveText('demo');
  verify('CHECK_CART', 1, Number(await page.getByTestId('quantity').innerText()));
  await expect(page.getByTestId('qty')).toHaveValue('1');
  await expect(page.getByTestId('destination')).toHaveText('Abiko');
  await expect(page.getByTestId('count')).toHaveText('0');
}

async function walkthrough(page, slow, verify) {
  async function click(name) {
    await page.getByTestId(name).click();
    if (slow) await test.step('waitForTimeout(400)', () => page.waitForTimeout(400));
  }

  await test.step('login', async () => {
    await page.goto('/');
    await click('login');
    await expect(page.getByTestId('cart')).toBeVisible();
  });
  await test.step('cart', async () => {
    await click('cart');
    await expect(page.getByTestId('address')).toBeVisible();
    verify('CHECK_CART', 1, Number(await page.getByTestId('quantity').innerText()));
  });
  await test.step('address', async () => {
    await click('address');
    await verifyCheckout(page, verify);
  });
}

let snapshotKey;
test.beforeAll(async ({ browser, shopURL }, { project }) => {
  if (project.name !== 'fork') return;
  await test.step('prepare', async () => {
    const context = await browser.newContext({ baseURL: shopURL });
    try {
      await walkthrough(await context.newPage(), false, compare('C01', 'setup'));
      const response = await context.request.post('/snapshot');
      await expect(response).toBeOK();
      snapshotKey = (await response.json()).key;
      expect(snapshotKey).toBeTruthy();
    } finally {
      await context.close();
    }
  });
});

for (const item of cases) {
  test(item.id, async ({ page }, { project }) => {
    const verify = compare(item.id);
    if (project.name === 'fork' && item.id !== 'C01') {
      await test.step('restore', async () => {
        const response = await page.request.post('/restore', { data: { key: snapshotKey } });
        await expect(response).toBeOK();
        await page.goto('/checkout');
        await verifyCheckout(page, verify);
      });
    } else {
      await walkthrough(page, project.name === 'slow', verify);
    }

    await test.step('purchase', async () => {
      await page.getByTestId('qty').selectOption(String(item.qty));
      await page.getByTestId('code').fill(item.code);
      await page.getByTestId('payment').selectOption(item.payment);
      await page.getByTestId('order').click();
      const status = page.getByTestId('status');
      await expect(status).toBeVisible();
      verify('CHECK_STATUS', item.status, await status.innerText());
      verify('CHECK_TOTAL', item.total, Number(await page.getByTestId('total').innerText()));
      verify('CHECK_COUNT', item.count, Number(await page.getByTestId('count').innerText()));

      const response = await page.request.get('/state');
      await expect(response).toBeOK();
      const { orders } = await response.json();
      expect(orders).toHaveLength(item.count);
      for (const order of orders) expect(order.total).toBe(item.total);
    });
  });
}
