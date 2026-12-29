// relate.test.cjs: Tests of the connection between findings and recorded tests.
//
// Description:
// Verifies how a recorded test and a fixed wait are matched with the source, and
// how the result is shown.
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
const { terminal, html, describe } = require('../lib/scan-report.cjs');

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const imports = "import { test } from '@playwright/test';\n";
const attempt = (status = 'passed', steps) => ({ status, duration: 10, ...(steps ? { steps } : {}) });
const spec = (file, line, status = 'expected', results = [attempt()], extra) => ({ file, line, ...extra, tests: [{ status, results }] });
const hook = { category: 'hook', title: 'Before Hooks', steps: [] };
const wait = (file, line, column, duration, title = 'Wait for timeout') => ({ category: 'pw:api', title, duration, location: { file, line, column } });

function project(t, files) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-relate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, contents) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), contents);
  };
  for (const [name, contents] of Object.entries(files)) write(name, contents);
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const related = (...specs) => {
    write('run.json', JSON.stringify({ suites: [{ specs }] }));
    const result = run('--json', '--input', 'run.json');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).related;
  };
  return { write, run, related };
}

const waiting = imports + "test('a', async ({ page }) => {\n  await page.waitForTimeout(5);\n});\n";

test('T17 connects a finding with a test of the standard JSON report', t => {
  const { related } = project(t, { 'playwright.config.ts': "export default { testDir: 'tests' };", 'tests/a.spec.ts': waiting });
  assert.deepEqual(related(spec('a.spec.ts', 2, 'flaky', [attempt('failed', [{ title: 'step', duration: 1 }]), attempt()])), { matched: 1, unmatched: 0,
    items: [{ file: 'tests/a.spec.ts', line: 3, column: 9, rule: 'fixed-wait', tests: 1, failed: 0, flaky: 1, calls: null, waitMs: null }] });
  // One declaration can have several records, and each project counts.
  const loop = related(spec('a.spec.ts', 2), spec('a.spec.ts', 2, 'unexpected', [attempt('failed')]), spec('tests/a.spec.ts', 2, 'skipped', []));
  assert.deepEqual([loop.matched, loop.unmatched, loop.items[0].tests, loop.items[0].failed], [2, 0, 2, 1]);
});

test('T18 matches only an unambiguous file, line, and column', t => {
  const { write, related } = project(t, { 'one/a.spec.ts': waiting, 'two/a.spec.ts': waiting });
  assert.deepEqual(related(spec('a.spec.ts', 2)), { matched: 0, unmatched: 1, items: [] });
  assert.equal(related(spec('one/a.spec.ts', 2)).matched, 1);
  assert.equal(related(spec('one/a.spec.ts', 3)).unmatched, 1);
  assert.equal(related(spec('e/a.spec.ts', 2), spec('/one/a.spec.ts', 2), spec(undefined, 2)).unmatched, 3);
  // Only one of the files has a test in the recorded line.
  write('two/a.spec.ts', '\n' + waiting);
  assert.equal(related(spec('a.spec.ts', 2)).items[0].file, 'one/a.spec.ts');

  write('one/a.spec.ts', imports + "test\n  .fail('a', async ({ page }) => { await page.waitForTimeout(5); });\n");
  assert.equal(related(spec('one/a.spec.ts', 3)).items.length, 1);
  assert.equal(related(spec('one/a.spec.ts', 2)).unmatched, 1);

  write('one/a.spec.ts', imports + "test('a', async ({ page }) => { await page.waitForTimeout(5); }); test.only('b', () => {});\n");
  const at = column => related(spec('one/a.spec.ts', 2, 'expected', [attempt()], { column }));
  // Playwright records the position before the arguments, or the start of the name.
  for (const [column, matched, items] of [[1, 1, 1], [5, 1, 1], [72, 1, 0], [30, 0, 0], [undefined, 0, 0]]) {
    const result = at(column);
    assert.deepEqual([result.matched, result.items.length], [matched, items], String(column));
  }
});

test('a finding belongs to a test through its call or its callback, but not through the selection of tests', t => {
  const { related } = project(t, { 'a.spec.ts': imports + `test.only('a', flow);
async function flow({ page }) { await page.goto('/'); }
async function other(page) { await page.waitForTimeout(5); }
test('b', { tag: '@b' }, async ({ page }) => { page.click('a', { force: true }); });
` });
  const { items } = related(spec('a.spec.ts', 2), spec('a.spec.ts', 5, 'unexpected', [attempt('failed')]));
  assert.deepEqual(items.map(item => [item.line, item.rule, item.failed]),
    [[5, 'no-assertion', 1], [5, 'forced-action', 1], [5, 'missing-await', 1], [2, 'no-assertion', 0]]);
});

test('T19 counts the recorded calls of a fixed wait in an imported file', t => {
  const { related } = project(t, {
    'tests/a.spec.ts': imports + "import { pause } from '../pages/pause';\ntest('a', async ({ page }) => { await pause(page); });\n",
    'pages/pause.ts': 'export async function pause(page) {\n  await page\n    .waitForTimeout(5);\n  await page.waitForTimeout(6);\n}\n',
  });
  const result = (...steps) => attempt('passed', [hook, { category: 'test.step', title: 'step', steps }]);
  const record = (...results) => related(spec('tests/a.spec.ts', 3, 'expected', results));
  const pause = (duration, title) => wait('pages/pause.ts', 3, 6, duration, title);
  const { matched, items } = record(result(pause(7)), result(pause(9, 'page.waitForTimeout(5)'), { ...pause(50), category: 'expect' }));
  assert.equal(matched, 1);
  assert.deepEqual(items, [{ file: 'pages/pause.ts', line: 2, column: 9, rule: 'fixed-wait', tests: 1, failed: 0, flaky: 0, calls: 2, waitMs: 16 }]);
  const [unknown] = record(result(pause(7), pause(-1))).items;
  assert.deepEqual([unknown.calls, unknown.waitMs], [2, null]);
  assert.deepEqual(record(result({ category: 'pw:api', title: 'Wait for timeout', duration: 1 })).items, []);
});

test('distinguishes a fixed wait that did not run from one that was not recorded', t => {
  const { related } = project(t, { 'a.spec.ts': waiting });
  const [idle] = related(spec('a.spec.ts', 2, 'expected', [attempt('passed', [hook])])).items;
  assert.deepEqual([idle.calls, idle.waitMs], [0, 0]);
  const [missing] = related(spec('a.spec.ts', 2, 'expected', [attempt('passed', [{ ...wait('a.spec.ts', 3, 14, 5), location: undefined }])])).items;
  assert.deepEqual([missing.calls, missing.waitMs], [null, null]);
});

test('T20 there is no connection without a report or a test file', t => {
  const { write, run, related } = project(t, { 'a.spec.ts': waiting });
  assert.equal(JSON.parse(run('--json').stdout).related, null);
  assert.deepEqual(related(spec('a.spec.ts', 2, 'skipped', [])), { matched: 0, unmatched: 0, items: [] });
  write('a.spec.ts', '');
  assert.equal(related(spec('a.spec.ts', 2)), null);
});

test('the terminal shows five findings, and the HTML page shows all of them', t => {
  const lines = Array.from({ length: 7 }, (_, i) => `  await page.waitForTimeout(${i});\n`).join('');
  const { run, related } = project(t, { 'a.spec.ts': imports + "test('a', async ({ page }) => {\n" + lines + '});\n' });
  const steps = [hook, wait('a.spec.ts', 4, 14, 1500), wait('a.spec.ts', 5, 14, 2500)];
  const { items } = related(spec('a.spec.ts', 2, 'unexpected', [attempt('failed', steps)]), spec('b.spec.ts', 2));
  assert.deepEqual(items.map(item => item.line), [5, 4, 3, 6, 7, 8, 9]);
  const text = run('--input', 'run.json', '--out', 'out').stdout;
  assert.ok(text.includes(`Findings in recorded tests
  a.spec.ts:5:9  fixed-wait  1 test, 1 failed, 0 flaky, 2.50 s waited
  a.spec.ts:4:9  fixed-wait  1 test, 1 failed, 0 flaky, 1.50 s waited
`), text);
  assert.ok(text.includes(`  +2 more. Use --json or --out for all findings.
A finding and a failure in the same test can have different causes.
1 recorded test could not be matched to the source.
`), text);
  assert.ok(text.indexOf('Slowest tests') < text.indexOf('Findings in recorded tests'));

  const data = { files: 1, importedFiles: 0, declarations: 1, configs: [], findings: [], warnings: [], report: 'run.json',
    runtime: { groups: [], flakyTests: [], slowest: [] }, related: { matched: 0, unmatched: 2, items: items.map(item => ({ ...item, file: '<b>.ts' })) } };
  const page = html(describe(data, '0.1.0'));
  assert.equal(page.match(/<td>fixed-wait<\/td><td>1 test, 1 failed, 0 flaky<\/td>/g).length, 7);
  assert.match(page, /<td>1<\/td><td>2\.50 s<\/td><td>&lt;b&gt;\.ts:5:9<\/td>/);
  data.related = { matched: 0, unmatched: 2, items: [] };
  for (const render of [terminal, html]) {
    assert.match(render(describe(data, '0.1.0')), /2 recorded tests could not be matched to the source\./);
    assert.doesNotMatch(render(describe(data, '0.1.0')), /Findings in recorded tests/);
  }
});
