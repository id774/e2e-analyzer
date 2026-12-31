// inspect-checks.test.cjs: Tests of the rules for ineffective checks.
//
// Description:
// Verifies which calls are reported as missing-await, swallowed-assertion,
// one-shot-check, and no-assertion, and which similar calls are not.
//
// Usage:
// npm run check
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-31
//      Cover error handlers that return a fixed value or nothing.
// v1.0 2026-12-29
//      Initial release.

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectSource } = require('../lib/inspect-source.cjs');

const cli = path.resolve(__dirname, '../bin/e2e-audit.cjs');
const imports = "import { test, expect } from '@playwright/test';\n";
const added = ['missing-await', 'no-assertion', 'one-shot-check', 'swallowed-assertion'];
const inspect = (source, options) => inspectSource(source, 'a.spec.ts', options).findings.filter(f => added.includes(f.rule));
const found = (source, options) => inspect(source, options).map(f => f.rule);
const only = (rule, source, options) => found(source, options).filter(item => item === rule);
// The final assertion keeps the test from being reported as one without an assertion.
const body = code => imports + `test('a', async ({ page }) => {\n${code}\nexpect(1).toBe(1);\n});`;

test('T01 reports an asynchronous call without await', () => {
  for (const code of ["expect(page.getByText('a')).toBeVisible();", 'expect.poll(() => load()).toBe(1);',
    "page.getByRole('button').click();", "test.step('b', async () => {});", "expect(page).not.toHaveURL('/');",
    'expect.soft(page).toHaveTitle("a");', 'expect(load()).resolves.toBe(1);', 'expect(async () => {}).toPass();',
    'expect(response).toBeOK();', "this.page.press('a', 'Enter');", "dialog.locator('a').first().waitFor();",
    "const button = page.getByRole('button'); button.first().click();", "page?.goto('/');", "(page as Page).reload();",
    "const button = await page.getByRole('button'); button.click();", "const field = await dialog.locator('a').nth(1); field.fill('b');",
    "const rows = await page.locator('a').all(); rows[0].click();", "(await page.getByRole('button')).click();"])
    assert.deepEqual(found(body(code)), ['missing-await'], code);
  assert.deepEqual(inspect(body("  page.getByRole('button')\n.click();")), [{ rule: 'missing-await', line: 3, column: 3 }]);
  for (const source of ["const { expect } = require('@playwright/test'); expect(a).toBeVisible();",
    "import * as pw from '@playwright/test'; pw.expect(a).toBeVisible();",
    "import { expect as check } from './fixtures'; check(a).toBeVisible();",
    "import { check as expect } from '../lib/check'; expect(a).toBeVisible();"]) assert.deepEqual(found(source), ['missing-await'], source);
});

test('T02 accepts a call whose promise is used', () => {
  const calls = ["expect(page.getByText('a')).toBeVisible()", 'expect.poll(() => load()).toBe(1)',
    "page.getByRole('button').click()", "test.step('b', async () => {})"];
  for (const call of calls) for (const code of [`await ${call};`, `void ${call};`, `return ${call};`, `${call}.then(() => {});`,
    `${call}.catch(() => {});`, `${call}.finally(() => {});`, `await Promise.all([${call}]);`, `const result = ${call};`,
    `result = ${call};`, `const run = () => ${call};`, `collect(${call});`]) assert.deepEqual(only('missing-await', body(code)), [], code);
});

test('T03 ignores a Jest file in a selected directory', () => {
  const source = `import { render, screen } from '@testing-library/react';
    import { Dialog } from './Dialog';
    test('a', async () => {
      render(Dialog);
      expect(screen.getByText('a')).toBeVisible();
      screen.getByRole('button').focus();
      expect(await screen.getByRole('button').textContent()).toBe('a');
      try { expect(1).toBe(1); } catch {}
    });
    test('b', () => { screen.getByRole('button').click(); });`;
  assert.deepEqual(found(source, { selected: true }), []);
  assert.deepEqual(found("import { expect, test } from 'vitest'; expect(a).toBeVisible();", { selected: true }), []);
  // Another package is accepted only in a selected test directory.
  const kit = "import { expect } from 'kit'; expect(a).toBeVisible();";
  assert.deepEqual([found(kit), found(kit, { selected: true })], [[], ['missing-await']]);
});

test('T04 ignores methods with the same names on other objects', () => {
  for (const code of ['new Map().clear();', '[].fill(0);', 'location.reload();', "document.querySelector('a').click();",
    "page.keyboard.press('a');", "const button = find('a'); button.click();", "page.on('click', () => {});"])
    assert.deepEqual(only('missing-await', body(code)), [], code);
  // A parameter or a declaration hides the imported function.
  assert.deepEqual(only('missing-await', imports + 'export const run = expect => { expect(a).toBeVisible(); };'), []);
  assert.deepEqual(only('missing-await', imports + "const button = page.locator('a'); each(button => { button.click(); });"), []);
});

test('T05 reports an assertion whose failure is ignored', () => {
  const check = "await expect(page.getByText('a')).toBeVisible()";
  for (const code of [`try { ${check}; } catch {}`, `try { ${check}; } catch (err) { console.log(err); console.warn('b'); }`,
    `try { if (a) { ${check}; } } catch { /* The text is optional. */ }`, 'try { expect(1).toBe(2); } catch {}',
    `try { try { ${check}; } finally { a(); } } catch {}`, `${check}.catch(() => {});`, `${check}.catch(err => console.log(err));`,
    `try { ${check}.catch(() => {}); } catch {}`, `${check}.catch(() => null);`, `${check}.catch(() => undefined);`,
    `${check}.catch(() => false);`, `${check}.catch(() => { return; });`, `${check}.catch(err => { console.log(err); return 'a'; });`,
    `void ${check.slice(6)}.catch(() => 0);`, `const result = ${check}.catch(() => undefined);`,
    `try { ${check}; } catch { return; }`, `try { ${check}; } catch (err) { console.log(err); return undefined; }`,
    `try { ${check}; } catch { return void 0; }`]) assert.deepEqual(found(body(code)), ['swallowed-assertion'], code);
  // A handler can return nothing or a fixed value in several ways.
  for (const value of ['void 0', 'console.log(1)', 'void console.log(1)', '-1', '1n', 'NaN', '-Infinity', '!0', '`a`', '/a/',
    '[]', "[null, 'a']", '({})', "({ a: false, 'b': [1] })", '(null as any)']) for (const handler of [`() => ${value}`, `() => { return ${value}; }`])
    assert.deepEqual(found(body(`${check}.catch(${handler});`)), ['swallowed-assertion'], handler);
  for (const value of ['void 0', 'console.log(1)', 'void console.log(1)'])
    assert.deepEqual(found(body(`const result = ${check}.catch(() => ${value});`)), ['swallowed-assertion'], value);
  assert.deepEqual(inspect(body(`try {\n  ${check};\n} catch {}`)), [{ rule: 'swallowed-assertion', line: 4, column: 9 }]);
});

test('T06 accepts an error handler that uses the failure', () => {
  const check = "await expect(page.getByText('a')).toBeVisible()";
  for (const code of [`try { ${check}; } catch { failed = true; }`, `try { ${check}; } catch (err) { throw err; }`,
    `try { ${check}; } catch { expect(1).toBe(2); }`, `try { ${check.replace('expect', 'expect.soft')}; } catch {}`,
    `try { run(async () => { ${check}; }); } catch {}`, `try { ${check}; } finally { a(); }`, `try { a(); } catch { ${check}; }`,
    `try { a(); } catch {} finally { ${check}; }`, `try { try { ${check}; } catch (err) { throw err; } } catch {}`,
    `${check}.catch(err => { failed = err; });`, `${check}.catch(handle);`, `const failed = ${check}.catch(() => true);`,
    `if (${check}.catch(() => 'a')) a();`, `return ${check}.catch(() => false);`, `${check}.catch(() => a());`,
    `const shown = ${check}.then(() => true).catch(() => false);`, `try { ${check}; } catch { return false; }`,
    `try { ${check}; return true; } catch { return; }`,
    `const failed = ${check}.catch(() => -1);`, `${check}.catch(err => err);`, `${check}.catch(err => [err]);`, `${check}.catch(err => ({ err }));`,
    `${check}.catch(err => void handle(err));`, `${check}.catch(err => \`${'$'}{err}\`);`, `${check}.catch(() => failed);`,
    `${check}.catch(() => ({ ...a }));`])
    assert.deepEqual(only('swallowed-assertion', body(code)), [], code);
});

test('T07 reports a value that is read only once', () => {
  for (const code of ["expect(await page.getByText('a').isVisible()).toBe(true);", "expect(await page.locator('a').count()).toBeGreaterThan(1);",
    "expect.soft(await this.page.textContent('a')).not.toContain('b');", "const row = page.locator('a'); expect(await row.innerText()).toBe('b');",
    "const field = await page.getByTestId('a'); expect(await field.inputValue()).toBe('b');"])
    assert.deepEqual(found(body(code)), ['one-shot-check'], code);
  assert.deepEqual(inspect(body("  expect(await page.isVisible('a')).toBe(true);")), [{ rule: 'one-shot-check', line: 3, column: 3 }]);
});

test('T08 accepts a value that is read again or does not come from the page', () => {
  const check = "expect(await page.getByText('a').isVisible()).toBe(true);";
  for (const code of [`await expect(async () => { ${check} }).toPass();`, `const run = async () => { ${check} }; await expect(run).toPass();`,
    `await expect.poll(async () => { ${check} return 1; }).toBe(1);`, "await expect.poll(async () => await page.isVisible('a')).toBe(true);",
    'expect(await load()).toBe(1);', "const text = await page.textContent('a'); expect(text).toBe('b');",
    "const list = await page.locator('a').evaluateAll(read); list.fill(0);", "const box = await page.locator('a').boundingBox(); box.clear();",
    "expect((await page.textContent('a')).trim()).toBe('b');", "expect(await page.title()).toBe('a');"])
    assert.deepEqual(found(body(code)), [], code);
});

const tests = (code, before = '') => imports + before + `\ntest('a', async ({ page, context, request }) => { ${code} });`;

test('T09 reports a test that operates the page without an assertion', () => {
  const steps = "await page.goto('/'); await page.getByRole('button').click();";
  for (const source of [tests(steps), tests('await open(page);', `async function open(page) { ${steps} }`),
    tests('await open(page);', `const open = async page => { ${steps} };`), imports + `test('a', flow); async function flow({ page }) { ${steps} }`,
    tests(`await test.step('b', async () => { ${steps} });`), tests(`await test.step('b', open);`, `const open = async page => { ${steps} };`),
    tests(`await Promise.all([page.goto('/'), page.waitForLoadState()]); console.log(JSON.stringify({ a: 1 }));`),
    tests(`${steps} await context.clearCookies(); await request.get('/'); await page.keyboard.press('a'); test.info().annotations.push({});`),
    tests(`const row = page.locator('a'); for (const n of [1, 2]) await row.nth(Number(n)).fill(String(n)); test.slow();`),
    tests(`await page.goto('/'); await new Promise(resolve => setTimeout(resolve, 10));`),
    tests(steps, "test.beforeEach(() => { expect(1).toBe(1); }); test.afterEach(async ({ page }) => { await page.goto('/logout'); });"),
    `const { test } = require('@playwright/test'); test.only('a', async ({ page }) => { ${steps} });`])
    assert.deepEqual(found(source), ['no-assertion'], source);
  assert.deepEqual(inspect(tests(steps)), [{ rule: 'no-assertion', line: 3, column: 1 }]);
  assert.deepEqual(found(tests(steps), { imported: true }), []);
});

test('T10 accepts a test that verifies something or that cannot be examined completely', () => {
  const steps = "await page.goto('/'); await page.click('a');";
  for (const source of [tests(''), tests('await page.waitForTimeout(10); await page.waitForLoadState();'), tests('await page.waitForNavigation();'),
    imports + `test.skip('a', async ({ page }) => { ${steps} });`, imports + `test.fixme('a', async ({ page }) => { ${steps} });`,
    // An expected failure passes only when an operation fails.
    imports + `test.fail('a', async ({ page }) => { ${steps} });`, imports + `test.fail.only('a', async ({ page }) => { ${steps} });`,
    tests(steps + ' await check(page);', "async function check(page) { await expect(page).toHaveURL('/'); }"),
    tests(steps + ' await check(page);', "import { check } from './check';"), tests(steps + ' await page.context().storageState({ path });'),
    tests(steps + " await page.waitForURL('/home');"), tests(steps + " await page.locator('b').waitFor();"),
    tests(steps, "test.afterEach(async ({ page }) => { await expect(page).toHaveURL('/'); });"), tests(steps, 'test.afterEach(clean);'),
    tests(steps + " if (await page.locator('b').count()) throw new Error('b');"), tests(steps + ' await this.verify();'),
    tests(steps + ' await new LoginPage(page).open();'), tests(steps + ' [1].forEach(check);', "import { check } from './check';"),
    tests(steps + " await test.step('b', check);", "import { check } from './check';"), tests(steps + ' test.skip(slow);'),
    tests(steps + ' assert(true);', "import assert from 'node:assert';"), imports + `test('a', wrap(async ({ page }) => { ${steps} }));`,
    imports + `test('a', async ({ page, login }) => { ${steps} await login('b'); });`,
    imports + `test('a', async () => { const page = new Shop(); await page.goto('/'); await page.verify(); });`,
    // A global expect belongs to an unknown library, so it can be an assertion.
    `import { test } from '@playwright/test'; test('a', async ({ page }) => { ${steps} expect(page).toBe(1); });`])
    assert.deepEqual(only('no-assertion', source), [], source);
});

test('a finding of an existing rule comes first at the same position', () => {
  const { findings } = inspectSource(body("page.click('a', { force: true });"), 'a.spec.ts');
  assert.deepEqual(findings.map(f => f.rule), ['forced-action', 'missing-await']);
  assert.deepEqual(found("import { expect } from './a'; try { expect(await page.isVisible('a')).toBe(true); } catch {}"),
    ['one-shot-check', 'swallowed-assertion']);
});

test('T11 reports a missing await in an imported page object as an error', t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-checks-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'a.spec.ts'), "import { test } from '@playwright/test'; import { Shop } from './shop';\n" +
    "test('a', async ({ page }) => { await new Shop(page).open(); });");
  fs.writeFileSync(path.join(root, 'shop.ts'), "import { test } from '@playwright/test';\nexport class Shop {\n" +
    "  constructor(readonly page) {}\n  async open() {\n    this.page.click('a');\n  }\n}\n" +
    "test('helper', async ({ page }) => { await page.goto('/'); });");
  const result = spawnSync(process.execPath, [cli, '--json', '--fail-on', 'error'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).findings, [{ file: 'shop.ts', rule: 'missing-await', line: 5, column: 5, severity: 'error',
    advice: 'Add await. The test can end before this call finishes, and a failure can be missed.' }]);
});
