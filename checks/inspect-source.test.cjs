// inspect-source.test.cjs: Tests of the source inspection.
//
// Description:
// Verifies configuration reading, test detection, findings, and imports.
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
// v1.1 2026-12-29
//      Verify which imports are collected and which test functions are recognized.
//      Expect the findings of the rules for ineffective checks. Verify that only
//      test directories which are certainly unused are left out.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectSource } = require('../lib/inspect-source.cjs');

const config = source => inspectSource(source, 'playwright.config.ts', { config: true });
const rules = result => result.findings.map(f => f.rule);

test('reads TS config, projects and JSON output options without running user code', () => {
  const result = config(`
    import { defineConfig as make } from '@playwright/test';
    throw new Error("must never run");
    const base = { testDir: 'e2e' } as const;
    const outputFile = 'ci/results.json';
    const projects = [{ testDir: 'mobile' }, { testDir: "e2e" }];
    const metadata = { testDir: 'unrelated' };
    export default make({ ...base, projects, reporter: [
      ['junit', { outputFile: 'wrong.xml' }], ['json', { outputFile }]
    ] } satisfies PlaywrightTestConfig);
  `);
  assert.equal(result.playwright, true);
  assert.deepEqual(result.testDirs, ['e2e', 'mobile']);
  assert.deepEqual(result.reportFiles, ['ci/results.json']);
  assert.equal(result.dynamic, false);
});

test('projects without testDir use the config directory unless the config sets one', () => {
  for (const [source, expected] of [
    ["{ projects: [{ name: 'desktop' }, { name: 'mobile', testDir: 'mobile' }] }", ['mobile', '.']],
    ["{ testDir: 'e2e', projects: [{ name: 'desktop' }, { testDir: 'mobile' }] }", ['e2e', 'mobile']],
    ["{ ...base, projects: [{ name: 'desktop' }, { testDir: 'mobile' }] }", ['e2e', 'mobile']],
    ["{ projects: [{ ...mobile, name: 'a' }, { ...mobile, name: 'b' }] }", ['mobile']],
    ["{ projects: [{ name: 'desktop', ...unknown }, { testDir: 'mobile' }] }", ['mobile']],
  ]) {
    const { testDirs } = config("const base = { testDir: 'e2e' }; const mobile = { testDir: 'mobile' }; export default " + source);
    assert.deepEqual(testDirs, expected, source);
  }
});

test('leaves out a testDir only when it is certain that no project uses it', () => {
  const both = ['unit', 'e2e'], own = "projects: [{ testDir: 'e2e' }]";
  for (const [source, expected] of [
    ["export default { ...base, testDir: 'e2e' }", ['e2e']],
    ["export default { testDir: 'e2e', ...base }", ['unit']],
    [`export default defineConfig({ ...base, ${own} })`, ['e2e']],
    [`const config = { ...base, testMatch: /a/, ${own} }; dotenv.config(); export default config`, ['e2e']],
    [`module.exports = { ...base, ${own} }`, ['e2e']],
    ["export default { ...base, projects: [{ testDir: 'e2e' }, { name: 'a' }] }", both],
    ["export default { projects: [{ name: 'a' }, { testDir: 'e2e' }] }", ['e2e', '.']],
    ["const list = [{ testDir: 'e2e' }]; export default { ...base, projects: [...list, { testDir: 'api' }] }", ['e2e', 'api']],
    // The default directory is used although only a value that is replaced states it.
    ["const preset = { projects: [{ testDir: './' }] }; export default { ...preset, projects: [{ ...devices.a }, { testDir: 'e2e' }] }", ['e2e', '.']],
    // Playwright runs no test here, but the scan must not become wider.
    ["export default { ...base, projects: [] }", ['unit']],
    // Other objects and modules do not change the configuration.
    [`const env = require('dotenv'), options = { path: 'a' }; env.config(options); module.exports = { ...base, ${own} }`, ['e2e']],
    // Several arguments are merged by rules of their own, which can bring the first values back.
    ["export default defineConfig(base, { testDir: 'e2e' })", both],
    [`export default defineConfig({ ...base, ${own} }, { projects: undefined })`, both],
    ["export default defineConfig({ projects: [base] }, { projects: [{ name: '', testDir: 'e2e' }] })", both],
    [`export default { ...base, ${own}, ...(CI ? { projects: undefined } : {}) }`, both],
    [`export default { ...base, ${own}, ...unknown }`, both],
    ["export default { ...base, projects: [{ ...unknown, testDir: 'e2e' }] }", both],
    ["export default { ...base, projects: [{ testDir: 'e2e' }, { testDir: load() }] }", both],
    ["export default { ...base, projects: [{ testDir: 'e2e' }, ...load()] }", both],
    ["export default { ...base, projects: [{ testDir: 'e2e' }, { testDir: '' }] }", both],
    ["export default { ...base, projects: CI ? [{ testDir: 'e2e' }] : [] }", ['unit']],
    [`const config = { ...base, ${own} }; config.projects.push({ name: 'a' }); export default config`, both],
    [`const config = defineConfig({ ...base, ${own} }); if (CI) config.projects = undefined; module.exports = config`, both],
    ["const projects = [{ testDir: 'e2e' }]; for (const name of names) projects.push({ name }); export default { ...base, projects }", both],
    [`const config = { ...base, ${own} }; const add = () => config.projects.push({ name: 'a' }); add(); export default config`, both],
    [`const config = { ...base, ${own} }; const { projects } = config; projects.push({ name: 'a' }); export default config`, both],
    [`const config = { ...base, ${own} }; const other = Object.assign(config, load()); export default config`, both],
  ]) {
    const { testDirs } = config("import { defineConfig, devices } from '@playwright/test'; const base = { testDir: 'unit' }; " + source);
    assert.deepEqual(testDirs, expected, source);
  }
});

test('CJS config reports patterns and dynamic paths as incomplete', () => {
  for (const code of ['testMatch: /spec/', 'testIgnore: "**/unit/**"', 'testDir: process.env.E2E', '...custom']) {
    const result = config(`
      const { defineConfig } = require('playwright/test');
      module.exports = defineConfig({ projects: [{testDir:'known'}], ${code} });
    `);
    assert.deepEqual(result.testDirs, ['known']);
    assert.equal(result.dynamic, true);
  }
  assert.ok(config('module.exports = load()').dynamic);
});

test('counts aliases and scoped fixtures, skipping conditional guards and shadowed parameters', () => {
  const result = inspectSource(`
    import { test as base } from '@playwright/test';
    const t = base.extend<{ x: string }>({});
    const identity = <T>(x: T) => x;
    for (const title of cases) {
      const scoped = t.extend({});
      scoped(title, async () => {});
    }
    scoped("unbound", cb);
    function unrelated(t) { t.only('shadowed', cb); }
    t.describe.serial.only("suite", () => {
      t.only('active', cb);
      t.skip('deferred', cb);
      t.fixme('later', {tag: '@x'}, async () => {});
      t.skip(cond, 'guard');
      t.skip(({ browserName }) => browserName === 'webkit', 'guard');
      t.fail(cond, 'guard');
      t.skip();
    });
    t.describe.configure({ mode: 'serial' });
  `, 'cart.spec.ts');
  assert.equal(result.declarations, 4);
  assert.deepEqual(rules(result), [
    'serial-suite', 'focused-test', 'focused-test', 'skipped-test', 'skipped-test', 'serial-suite',
  ]);
});

test('recognizes require, namespaced imports and local fixtures', () => {
  for (const [statement, binding] of [
    ["const { test: suite } = require('./fixtures')", 'suite'],
    ["import * as pw from 'playwright/test'", 'pw.test'],
    ["import { test } from '../lib/test.cjs'", 'test'],
    ["const setup = require('@playwright/test').test", 'setup'],
  ]) {
    const result = inspectSource(statement + '; ' + binding + '.only("case", fn);', 'suite.spec.js');
    assert.equal(result.playwright, true);
    assert.equal(result.declarations, 1);
    assert.deepEqual(rules(result), ['focused-test']);
  }
});

test('recognizes a local fixture that is renamed to test on import', () => {
  for (const statement of ["import { authTest as test } from './fixtures'", "const { authTest: test } = require('./fixtures')"]) {
    const result = inspectSource(statement + "; test.only('case', fn);", 'suite.spec.js');
    assert.equal(result.playwright, true);
    assert.equal(result.declarations, 1);
    assert.deepEqual(rules(result), ['focused-test']);
  }
  assert.equal(inspectSource("import { check as test } from 'other-runner'; test.only('case', fn);", 'a.spec.js').declarations, 0);
});

test('flags explicit alternative test runners only in files without Playwright', () => {
  for (const source of ['vitest', '@jest/globals', 'mocha', 'node:test']) {
    for (const statement of [`import { test } from '${source}';`, `const {test} = require('${source}');`]) {
      assert.equal(inspectSource(statement, 'unit.test.js').otherRunner, true);
      const mixed = inspectSource(statement + "import { expect } from '@playwright/test';", 'suite.spec.js');
      assert.equal(mixed.otherRunner, undefined);
    }
  }
});

test('collects the literal paths of imports that load code', () => {
  const { imports } = inspectSource(`
    import './setup'; import a, { type A } from './a'; import {} from './empty';
    export * from './b'; export { c } from './c';
    import d = require('./d');
    const e = require('./e'); test('x', async () => { await import('./f'); require(\`./g\`); });
    import type { T } from './type'; import { type U, type V } from './types';
    export type { W } from './type'; export type * from './type'; export { type X } from './types';
    import type Y = require('./type'); type Z = typeof import('./type');
    require(name); import('./' + name); require.resolve('./resolved'); require('./e');
  `, 'a.spec.ts');
  assert.deepEqual(imports, ['./setup', './a', './empty', './b', './c', './d', './e', './f', './g']);
});

test('findings contain rule IDs and one-based locations, never source text', () => {
  const result = inspectSource(`// page.waitForTimeout(12)
const code = "test.only('secret', fn)";
  page.waitForTimeout(1_000);
page?.waitForTimeout(delay);
await page.waitForLoadState('networkidle');
page.goto(url, { waitUntil: 'networkidle' });
await page.locator('secret').click({force:true});
await page.fill('input', value, {force: false});
page.on('click', () => {});
const jsx = <span>test.skip('secret', fn)</span>;`, 'cart.spec.tsx');
  assert.deepEqual(result.findings.filter(f => f.rule === 'fixed-wait'), [
    { rule: 'fixed-wait', line: 3, column: 3, ms: 1000 },
    { rule: 'fixed-wait', line: 4, column: 1 },
  ]);
  assert.deepEqual(rules(result), ['fixed-wait','missing-await','fixed-wait','missing-await',
    'network-idle','network-idle','missing-await','forced-action']);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
  assert.throws(() => inspectSource('function (', 'invalid.spec.js'), SyntaxError);
});

const select = (source, file = 'a.spec.ts') => inspectSource(source, file, { selected: true });

test('recognizes imported functions that a selected file calls like test functions', () => {
  const source = `
    import { loggedInTest, describe as group } from './fixtures/user';
    loggedInTest.only('pays', async ({ page }) => {});
    loggedInTest.skip('returns', { tag: '@slow' }, () => {});
    loggedInTest.describe('cart', () => {
      for (const size of [1, 2]) loggedInTest(\`adds \${size}\`, async () => {});
      if (process.env.CI) [1].forEach(n => { loggedInTest('n' + n, () => {}); });
    });
    group('orders', () => {});`;
  const result = select(source);
  assert.equal(result.declarations, 4);
  assert.deepEqual(rules(result), ['focused-test', 'skipped-test']);
  // Outside of a selected test directory, the name of the function is not enough.
  const other = inspectSource(source, 'a.spec.ts');
  assert.deepEqual([other.declarations, other.playwright, rules(other)], [0, false, []]);
});

test('recognizes a test function by its usage only outside of tests and other functions', () => {
  for (const [code, expected] of [
    ["run('a', fn);", 0], ["run('a', () => {});", 1], ["run(title, () => {});", 0], ["run(() => {}, 'a');", 0],
    ["run.fixme('a', () => {});", 1], ["run.step('a', () => {});", 0],
    ["if (ci) { run('a', () => {}); } else run('b', () => {});", 2],
    ["cases.map(name => run(`${name}`, () => {}));", 1], ["cases.map(run => run('a', () => {}));", 0],
    ["test('a', () => { run('b', () => {}); });", 1], ["test.beforeEach(() => { run('b', () => {}); });", 0],
    ["function add() { run('b', () => {}); }", 0], ["class Page { open() { run('b', () => {}); } }", 0],
    ["test.describe.serial('a', () => { run('b', () => {}); });", 1],
    ["const own = run.extend({}); run('a', () => {}); own('b', () => {});", 2],
  ]) assert.equal(select("import { run } from 'helpers';" + code).declarations, expected, code);
  assert.equal(select("function run() {} run('a', () => {});").declarations, 0);
});

test('recognizes test and expect from any module in a selected file', () => {
  for (const code of ["import { test } from 'kit'; test.only('a', fn);", "import { test as t } from 'kit'; t.only('a', fn);",
    "import suite from 'kit'; suite.only('a', () => {});", "import test from 'kit'; test.only('a', fn);",
    "const { test } = require('kit'); test.only('a', fn);", "const test = require('kit'); test.only('a', fn);",
    "import * as kit from 'kit'; kit.test.only('a', fn);"]) {
    const result = select(code);
    assert.deepEqual([result.declarations, rules(result)], [1, ['focused-test']], code);
  }
  const source = "import { test, expect as check } from 'kit'; test('a', () => { check(1).toBe(1); });";
  assert.equal(inspectSource(source, 'a.spec.ts', { selected: true, layers: true }).assertions.length, 1);
});

test('leaves files of other test runners out of a selected directory', () => {
  for (const source of ['ava', 'tap', 'tape', 'uvu', 'qunit', '@japa/runner'])
    assert.equal(select(`import { test } from '${source}'; test('a', () => {});`).otherRunner, true, source);
  assert.equal(select("import ava from 'ava'; const test = ava as TestFn; test('a', () => {});").otherRunner, true);
  const mixed = select("import { check } from './check'; import { vi } from 'vitest'; check('a', () => {});");
  assert.deepEqual([mixed.otherRunner, mixed.declarations], [true, 0]);
  for (const [code, expected] of [
    ["import './a'; describe('a', () => { it('b', () => {}); });", true], ["import './a'; it.each([1])('b', () => {});", true],
    ["import { it } from './a'; it('b', () => {});", undefined], ["import './a'; const { describe } = test; describe('b', fn);", undefined],
    ["import './a'; describe('a', () => { test('b', () => {}); });", undefined],
    ["import { make } from './a'; make(() => { it('b', () => {}); });", undefined],
  ]) assert.equal(select(code).otherRunner, expected, code);
});

test('recognizes other names of a test function and of its members', () => {
  const imports = "import { test, mergeTests as merge } from '@playwright/test'; import * as pw from '@playwright/test'; ";
  for (const [code, declarations, expected] of [
    ["const { describe } = test; describe.only('a', () => {});", 0, ['focused-test']],
    ["const { describe: group, only } = test; group.serial('a', () => {}); only('b', fn);", 1, ['serial-suite', 'focused-test']],
    ["const describe = test.describe; describe.skip('a', () => {});", 0, ['skipped-test']],
    ["const t = test.extend({}).extend({}); t.only('a', fn);", 1, ['focused-test']],
    ["test.extend({}).only('a', fn);", 1, ['focused-test']],
    ["const t = merge(test, test); t.only('a', fn);", 1, ['focused-test']],
    ["const t = pw.mergeTests(test, test).extend({}); t.only('a', fn);", 1, ['focused-test']],
    ["(test as any).only('a', fn);", 1, ['focused-test']],
    ["test[mode]('a', fn);", 0, []], ["const { [mode]: run } = test; run('a', fn);", 0, []],
    ["const info = test.info(); info.skip('a', fn);", 0, []],
    ["each(async ({ test }) => { test.only('a', fn); });", 0, []],
  ]) {
    const result = inspectSource(imports + code, 'a.spec.ts');
    assert.deepEqual([result.declarations, rules(result)], [declarations, expected], code);
  }
});

test('handles suites without a title, focused expected failures, steps, and forced selection', () => {
  for (const [code, declarations, expected] of [
    ["test.describe.skip(() => {});", 0, ['skipped-test']], ["test.describe.fixme(() => {});", 0, ['skipped-test']],
    ["test.describe.only(() => {});", 0, ['focused-test']], ["test.describe(() => {});", 0, []],
    ["test.fail.only('a', () => {});", 1, ['focused-test']],
    ["test('a', async () => { await test.step.skip('b', async () => {}); });", 1, []],
    ["test('a', async ({ page }) => { await page.locator('a').selectText({ force: true }); });", 1, ['no-assertion', 'forced-action']],
  ]) {
    const result = inspectSource("import { test } from '@playwright/test'; " + code, 'a.spec.ts');
    assert.deepEqual([result.declarations, rules(result)], [declarations, expected], code);
  }
});

test('recognizes an imported function through a derived name and a declared callback', () => {
  for (const [code, declarations, expected] of [
    ["const admin = base.extend({}); admin.only('a', () => {});", 1, ['focused-test']],
    ["const admin = base.extend({}).extend({}); admin.describe('a', () => { admin.only('b', () => {}); });", 1, ['focused-test']],
    ["const { describe } = base; describe.only('a', () => { base('b', () => {}); });", 1, ['focused-test']],
    ["base.only('a', flow); function flow() {}", 1, ['focused-test']],
    ["base.only('a', flow); export async function flow() {}", 1, ['focused-test']],
    ["base.only('a', other);", 0, []], ["const page = base.create({}); page.only('a', () => {});", 0, []],
  ]) {
    const result = select("import { base } from './fixtures/user'; " + code);
    assert.deepEqual([result.declarations, rules(result)], [declarations, expected], code);
  }
});

test('parses both forms of decorators', () => {
  for (const code of ['export @step class Page {}', 'class Page { accessor count = 1; }', '@step export class Page {}',
    'class Page { constructor(@inject() page: Page) {} }', 'class Page { @step open() {} }'])
    assert.deepEqual(inspectSource(code, 'page.ts').findings, [], code);
  assert.throws(() => inspectSource('class {', 'page.ts'));
});
