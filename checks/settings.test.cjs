// settings.test.cjs: Tests of the configuration review.
//
// Description:
// Verifies which settings are read, reported, or shown as unknown, and that the
// review does not change the result of a scan.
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
const { describe, terminal, html } = require('../lib/scan-report.cjs');

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const review = source => inspectSource(source, 'playwright.config.ts', { config: true }).settings;
const imports = "import { defineConfig, devices } from '@playwright/test'; const other = load();";
// The two settings that every configuration should have are present unless a case leaves them out.
const complete = code => imports + `export default defineConfig({ forbidOnly: true, use: { trace: 'on' }, ${code} });`;
const brief = settings => settings.map(({ setting, state, values, conditional }) => [setting, state, values, ...(conditional ? ['conditional'] : [])]);

test('T12 reports each setting that needs a review', () => {
  const settings = review(`export default {
  retries: 3,
  workers: 1, timeout: 5 * 60_000,
};`);
  assert.deepEqual(settings, [
    { setting: 'forbidOnly', state: 'review', line: 1, column: 16, values: [], conditional: false },
    { setting: 'trace', state: 'review', line: 1, column: 16, values: [], conditional: false },
    { setting: 'retries', state: 'review', line: 2, column: 3, values: [3], conditional: false },
    { setting: 'workers', state: 'review', line: 3, column: 3, values: [1], conditional: false },
    { setting: 'timeout', state: 'review', line: 3, column: 15, values: [300000], conditional: false },
  ]);
  assert.deepEqual(brief(review(complete('retries: 2, workers: 2, timeout: 120_000, expect: { timeout: 0 }, webServer: { timeout: 200_000 }'))), []);
  assert.deepEqual(brief(review(complete('timeout: 0'))), [['timeout', 'review', [0]]]);
});

test('T13 accepts the generated configuration of Playwright except for one worker in CI', () => {
  const settings = review(imports + `export default defineConfig({ testDir: './tests', fullyParallel: true,
    forbidOnly: !!process.env.CI, retries: process.env.CI ? 2 : 0, workers: process.env.CI ? 1 : undefined, reporter: 'html',
    use: { trace: 'on-first-retry' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }] });`);
  assert.deepEqual(brief(settings), [['workers', 'review', [1], 'conditional']]);
});

test('T14 shows only a setting that cannot be determined as unknown', () => {
  const source = code => imports + `export default defineConfig({ ${code} });`;
  assert.deepEqual(brief(review(source('workers: count(), retries: 1, ...other, projects: names.map(name => ({ name }))'))),
    [['forbidOnly', 'unknown', []], ['trace', 'unknown', []], ['workers', 'unknown', []]]);
  assert.deepEqual(brief(review(source("forbidOnly: true, use: { trace: 'off' }, projects: names.map(name => ({ name }))"))), [['trace', 'unknown', ['off']]]);
  assert.deepEqual(brief(review(source('forbidOnly: true, use: { ...other }'))), [['trace', 'unknown', []]]);
  assert.deepEqual(brief(review(source('forbidOnly: true, projects: [{ ...other }]'))), [['trace', 'unknown', []]]);
  assert.deepEqual(brief(review(source('forbidOnly: true, use: { trace: mode() }'))), [['trace', 'unknown', []]]);
  assert.deepEqual(brief(review(imports + 'export default other;')), [['forbidOnly', 'unknown', []], ['trace', 'unknown', []]]);
  assert.deepEqual(review('export const a = 1;'), []);
});

test('T15 accepts a trace that is recorded in a project', () => {
  for (const code of ["projects: [{ name: 'a' }, { use: { trace: 'on-first-retry' } }]", "use: { trace: 'off' }, projects: [{ use: { trace: 'on-first-retry' } }]",
    "use: { trace: { mode: 'on', sources: true } }", "use: { trace: process.env.CI ? 'on' : 'off' }", "use: process.env.CI ? { trace: 'on' } : {}",
    "projects: process.env.CI ? [{ use: { trace: 'on' } }] : [other]"])
    assert.deepEqual(review(imports + `export default { forbidOnly: true, ${code} };`), [], code);
  assert.deepEqual(brief(review("export default { forbidOnly: true, projects: [{ use: { trace: 'off' } }, { use: { trace: { mode: 'off' } } }] };")),
    [['trace', 'review', []]]);
  assert.deepEqual(brief(review("export default { forbidOnly: true, use: { trace: { mode: 'off' } } };")), [['trace', 'review', ['off']]]);
});

test('reads constants, conditions, and spreads, and uses the last value', () => {
  const constants = 'const minute = 60_000; const base = { retries: 5, workers: 4 }; const slow = { timeout: 3 * minute };';
  for (const [code, expected] of [
    ['...base', [['retries', 'review', [5]]]], ['...base, retries: 1', []], ['retries: 1, ...base', [['retries', 'review', [5]]]],
    ['...slow', [['timeout', 'review', [180000]]]], ['timeout: minute + minute * 2', [['timeout', 'review', [180000]]]],
    ['timeout: minute * factor', [['timeout', 'unknown', []]]], ['retries: -1', [['retries', 'unknown', []]]],
    ['retries: Number(process.env.RETRIES) || 3', [['retries', 'review', [3], 'conditional']]],
    ['retries: process.env.CI && 2', [['retries', 'unknown', [2], 'conditional']]],
    ['retries: process.env.CI ? 3 : 0', [['retries', 'review', [3, 0], 'conditional']]],
    ['retries: process.env.CI ? 3 : 3', [['retries', 'review', [3]]]], ['workers: undefined', []], ["workers: '50%'", []],
    ['...(process.env.CI && { workers: 1 })', [['workers', 'review', [1], 'conditional']]],
    ['workers: 2, ...(process.env.CI ? { workers: 1 } : {})', [['workers', 'review', [1, 2], 'conditional']]],
    ['...(process.env.CI ? base : slow)', [['retries', 'review', [5], 'conditional'], ['timeout', 'review', [180000], 'conditional']]],
    ["projects: [{ ...base, name: 'a' }, { ...base, name: 'b' }, { workers: 1 }]", [['retries', 'review', [5]], ['workers', 'review', [1]]]],
    ['projects: [...(process.env.CI ? [{ retries: 4 }] : [])]', [['retries', 'review', [4]]]],
    ['projects: [process.env.CI && { retries: 4 }]', [['retries', 'review', [4], 'conditional']]],
  ]) assert.deepEqual(brief(review(constants + complete(code))), expected, code);
});

test('forbidOnly needs a review only when no branch can set it', () => {
  for (const [code, expected] of [['', []], ['forbidOnly: undefined,', []], ['forbidOnly: false,', [false]],
    ['forbidOnly: process.env.CI ? false : undefined,', [false]], ['...(process.env.CI && { forbidOnly: false }),', [false]]])
    assert.deepEqual(review(`export default { ${code} use: { trace: 'on' } };`).map(item => [item.setting, item.state, item.values]),
      [['forbidOnly', 'review', expected]], code);
  for (const value of ['true', '!!process.env.CI', 'Boolean(ci)', 'process.env.CI ? true : false', 'ci ? undefined : true', 'process.env.CI || false'])
    assert.deepEqual(review(`export default { forbidOnly: ${value}, use: { trace: 'on' } };`), [], value);
});

test('merges the arguments of defineConfig and stops at circular values', () => {
  const merged = code => review(imports + `const base = { forbidOnly: true, retries: 4, use: { trace: 'on' } }; export default defineConfig(${code});`);
  assert.deepEqual(brief(merged("base, { retries: 1, use: { locale: 'en' } }")), []);
  assert.deepEqual(brief(merged("{ ...base, use: { locale: 'en' } }")), [['retries', 'review', [4]], ['trace', 'review', []]]);
  const circular = review('const a = { ...b, retries: c }; const b = { ...a }; const c = c ? 1 : c; export default a;');
  assert.deepEqual(brief(circular), [['forbidOnly', 'unknown', []], ['trace', 'unknown', []], ['retries', 'unknown', [1], 'conditional']]);
});

test('merges the projects of defineConfig by their names', () => {
  const merged = (base, code) => brief(review(imports + `const base = { forbidOnly: true, ${base} }; export default defineConfig(base, ${code});`));
  const base = "projects: [{ name: 'a', retries: 5, use: { trace: 'on' } }]";
  assert.deepEqual(merged(base, "{ projects: [{ name: 'b' }] }"), [['retries', 'review', [5]]]);
  assert.deepEqual(merged(base, "{ projects: [{ name: 'a', retries: 1, use: { locale: 'en' } }] }"), []);
  assert.deepEqual(merged(base, "{ projects: [{ name: 'a', use: { trace: 'off' } }] }"), [['trace', 'review', []], ['retries', 'review', [5]]]);
  assert.deepEqual(merged(base, '{ projects: [{ name: other }] }'), [['retries', 'review', [5]]]);
  assert.deepEqual(merged(base, '{ projects: other }'), [['retries', 'review', [5]]]);
  assert.deepEqual(merged("projects: [{ retries: 5 }], use: { trace: 'on' }", '{ projects: [{ retries: 1 }] }'), []);
  assert.deepEqual(merged("projects: [{ name: 'a', retries: 5 }], use: { trace: 'on' }", "{ projects: [{ name: 'a', workers: 1 }] }, { retries: 3 }"),
    [['retries', 'review', [5]], ['workers', 'review', [1]], ['retries', 'review', [3]]]);
});

function project(t, config) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, contents) => fs.writeFileSync(path.join(root, name), contents);
  write('playwright.config.ts', config);
  write('a.spec.ts', "import { test } from '@playwright/test';\ntest('a', async ({ page }) => { await page.waitForTimeout(1); });");
  const run = (...args) => spawnSync(process.execPath, [cli, '--no-report', ...args], { cwd: root, encoding: 'utf8' });
  return { root, write, run };
}

test('T16 the review does not change totals, exit codes, or a baseline', t => {
  const { root, write, run } = project(t, 'export default { retries: 3, workers: 1 };');
  const update = ['--baseline', 'base.json', '--update-baseline'];
  const collect = () => {
    const { settings, totals, findings } = JSON.parse(run('--json').stdout);
    run(...update);
    return [settings.length, { totals, findings, baseline: fs.readFileSync(path.join(root, 'base.json'), 'utf8'),
      codes: ['warning', 'error'].map(level => run('--fail-on', level).status), annotations: run('--annotate').stdout.match(/^::.*$/gm) }];
  };
  const [found, before] = collect();
  write('playwright.config.ts', "export default { forbidOnly: true, use: { trace: 'on' } };");
  const [none, after] = collect();
  assert.deepEqual([found, none], [4, 0]);
  assert.deepEqual(before, after);
  assert.deepEqual([after.totals, after.codes, after.annotations.length], [{ error: 0, warning: 1, info: 0 }, [1, 0], 1]);
});

test('the terminal and HTML output show the review before the baseline', t => {
  const { write, run } = project(t, "export default {\n  retries: process.env.CI ? 3 : 0, workers: count(), use: { trace: 'on' } };");
  assert.equal(run('--baseline', 'base.json', '--update-baseline').status, 0);
  assert.ok(run('--baseline', 'base.json').stdout.includes(`can change the totals.

Configuration review
  [review] playwright.config.ts:1:16  forbidOnly: not set  Set forbidOnly in CI, so that a focused test cannot exclude other tests.
  [review] playwright.config.ts:2:3  retries: 3 or 0 (conditional)  Check the tests that need this many retries. Retries can hide unstable tests.
  [unknown] playwright.config.ts:2:36  workers: not set  This setting could not be read. Check it in the configuration.

Baseline · base.json
`));
  write('playwright.config.ts', "export default { forbidOnly: true, use: { trace: 'on' } };");
  assert.doesNotMatch(run().stdout, /Configuration review/);
  // A configuration that cannot be parsed has no reviewed settings.
  write('playwright.config.ts', 'export default {');
  assert.deepEqual(JSON.parse(run('--json').stdout).settings, []);

  const scan = { files: 1, declarations: 1, importedFiles: 0, configs: [], findings: [], warnings: [] };
  const data = describe({ ...scan, settings: [{ file: '<b>.ts', line: 1, column: 1, setting: 'workers', state: 'unknown', values: ['<i>\x1b'], conditional: false }] }, '0.1.0');
  assert.match(html(data), /<h2>Configuration review<\/h2>\s*<div class="scroll">.*workers: &lt;i&gt;/s);
  assert.doesNotMatch(html(data), /<b>|<i>/);
  assert.doesNotMatch(terminal(data), /\x1b/);
  for (const render of [terminal, html]) assert.doesNotMatch(render(describe(scan, '0.1.0')), /Configuration review/);
});
