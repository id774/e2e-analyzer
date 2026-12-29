// baseline.test.cjs: Tests of the baseline.
//
// Description:
// Verifies the baseline file, the comparison with it, the exit codes, and the
// safety of writing it.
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
const { terminal, html } = require('../lib/scan-report.cjs');

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const wait = '  await page.waitForTimeout(100);\n';
const spec = body => "import { test } from '@playwright/test';\ntest('item', async ({page}) => {\n" + body + '});\n';
const dynamic = 'Custom patterns or dynamic settings. File selection is approximate.';
const unreadable = 'E2E Analyzer: Cannot read the baseline. Check the path and format, or create the file with --update-baseline.\n';
const compare = ['--baseline', 'base.json'];
const update = [...compare, '--update-baseline'];

// The project has two warnings, one note, and one scope warning.
function project(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-baseline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, contents) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), contents);
  };
  const read = name => fs.readFileSync(file(name), 'utf8');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const json = (...args) => JSON.parse(run('--json', ...args).stdout);
  write('playwright.config.ts', "export default { testMatch: '**/*.spec.ts' };");
  write('tests/a.spec.ts', spec(wait + wait) + "test.skip('later', async () => {});\n");
  return { root, file, write, read, run, json };
}

test('a baseline covers the current findings and scope warnings and is reproducible', t => {
  const { read, run, json } = project(t);
  assert.equal(run('--fail-on', 'warning').status, 1);
  const created = run(...update, '--fail-on', 'warning');
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /\n0 errors · 3 warnings · 1 note\nNot in the baseline: 0 errors · 0 warnings · 0 notes\n/);
  assert.ok(created.stdout.endsWith('\nUpdated the baseline base.json\n'));
  const first = read('base.json');
  assert.equal(first, JSON.stringify({
    schemaVersion: 1,
    findings: [
      { file: 'tests/a.spec.ts', rule: 'fixed-wait', count: 2 },
      { file: 'tests/a.spec.ts', rule: 'skipped-test', count: 1 },
    ],
    warnings: [{ file: 'playwright.config.ts', reason: dynamic, count: 1 }],
  }, null, 2) + '\n');
  const same = run(...compare, '--fail-on', 'warning');
  assert.equal(same.status, 0, same.stderr);
  assert.ok(same.stdout.includes('\n\nBaseline · base.json\n\nNo run measured.'), same.stdout);
  assert.equal(run(...update).status, 0);
  assert.equal(read('base.json'), first);
  assert.equal(Object.hasOwn(json(), 'baseline'), false);
});

test('moving code within a file does not create a new finding', t => {
  const { write, read, run } = project(t);
  run(...update);
  write('tests/a.spec.ts', '// A new first line.\n\n' + read('tests/a.spec.ts'));
  assert.equal(run(...compare, '--fail-on', 'warning').status, 0);
});

test('an additional finding reaches only its own threshold and stays visible', t => {
  const { root, write, run, json } = project(t);
  run(...update);
  write('tests/a.spec.ts', spec(wait.repeat(3)) + "test.skip('later', async () => {});\n");
  const result = run(...compare, '--fail-on', 'warning');
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes('\n0 errors · 4 warnings · 1 note\nNot in the baseline: 0 errors · 1 warning · 0 notes\n'));
  assert.ok(result.stdout.includes('\nBaseline · base.json\n  tests/a.spec.ts  fixed-wait  3 found, 2 in the baseline\n\n'));
  assert.equal(run(...compare, '--fail-on', 'error').status, 0);
  const data = json(...compare);
  assert.equal(data.findings.length, 4);
  assert.deepEqual(data.totals, { error: 0, warning: 4, info: 1 });
  assert.deepEqual(data.baseline, {
    file: 'base.json', totals: { error: 0, warning: 1, info: 0 },
    increased: [{ file: 'tests/a.spec.ts', rule: 'fixed-wait', severity: 'warning', count: 3, known: 2 }], outdated: 0,
  });
  const outside = spawnSync(process.execPath, [cli, '--json', ...compare, 'tests'], { cwd: root, encoding: 'utf8' });
  assert.equal(JSON.parse(outside.stdout).baseline.file, 'base.json');
});

test('a removed finding makes the baseline outdated without changing the exit code', t => {
  const { write, run, json } = project(t);
  run(...update);
  write('tests/a.spec.ts', spec(wait) + "test.skip('later', async () => {});\n");
  const result = run(...compare, '--fail-on', 'warning');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\n  1 baseline entry exceeds the current findings\. Use --update-baseline to update the file\.\n/);
  assert.equal(json(...compare).baseline.outdated, 1);
  write('tests/a.spec.ts', spec(''));
  assert.equal(json(...compare).baseline.outdated, 2);
  assert.match(run(...compare).stdout, /\n  2 baseline entries exceed the current findings\. Use/);
});

test('failed tests, flaky tests and runner errors are never covered', t => {
  const { write, read, run } = project(t);
  const result = status => ({ status, duration: 1 });
  write('run.json', JSON.stringify({ errors: [{ message: 'setup failed' }], suites: [{ specs: [{ file: 'a.spec.ts', line: 1, tests: [
    { status: 'unexpected', results: [result('failed')] },
    { status: 'flaky', results: [result('failed'), result('passed')] },
  ] }] }] }));
  const created = run('--input', 'run.json', '--json', ...update, '--fail-on', 'error');
  assert.equal(created.status, 1, created.stderr);
  const data = JSON.parse(created.stdout);
  assert.deepEqual(data.baseline.totals, { error: 2, warning: 1, info: 0 });
  assert.deepEqual(data.baseline.increased, []);
  const { findings, warnings } = JSON.parse(read('base.json'));
  assert.deepEqual([findings.length, warnings.length], [2, 1]);
});

test('an unusable baseline ends the command with exit code 2', t => {
  const { file, write, run } = project(t);
  const entry = { file: 'a.spec.ts', rule: 'fixed-wait', count: 1 };
  const baseline = change => JSON.stringify({ schemaVersion: 1, findings: [entry], warnings: [], ...change });
  const check = name => {
    const result = run(...compare);
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', unreadable], name);
  };
  check('missing');
  for (const content of ['{', 'null', baseline({ schemaVersion: 2 }), baseline({ warnings: {} }), baseline({ findings: null }),
    baseline({ findings: [null] }), baseline({ findings: [{ ...entry, file: 1 }] }), baseline({ findings: [{ ...entry, rule: undefined }] }),
    baseline({ warnings: [entry] }), baseline({ findings: [{ ...entry, count: 0 }] }), baseline({ findings: [{ ...entry, count: 1.5 }] }),
    baseline({ findings: [entry, { ...entry, count: 2 }] }), baseline() + ' '.repeat(2 * 1024 * 1024)]) {
    write('base.json', content);
    check(content.slice(0, 200));
  }
  write('base.json', baseline());
  assert.equal(run(...compare).status, 0);
  fs.renameSync(file('base.json'), file('real.json'));
  fs.symlinkSync(file('real.json'), file('base.json'));
  check('symbolic link');
  fs.rmSync(file('base.json'));
  fs.mkdirSync(file('base.json'));
  check('directory');
});

test('writing a baseline replaces a file safely and refuses links', t => {
  const { file, write, read, run } = project(t);
  const fail = (args, message) => {
    const result = run(...args);
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'E2E Analyzer: ' + message + '\n']);
  };
  fail(['--update-baseline'], '--update-baseline requires --baseline.');
  fail(['--baseline', ''], 'Check the paths. See --help.');
  write('base.json', 'not valid');
  assert.equal(run(...update).status, 0);
  assert.equal(run('--baseline', 'new/dir/base.json', '--update-baseline').status, 0);
  assert.equal(read('new/dir/base.json'), read('base.json'));

  write('real/target.json', 'unchanged');
  fs.symlinkSync(file('real'), file('linked'));
  fs.symlinkSync(file('real/target.json'), file('link.json'));
  fs.linkSync(file('real/target.json'), file('hard.json'));
  fail(['--baseline', 'linked/target.json', '--update-baseline'], 'Output path must not traverse symbolic links.');
  fail(['--baseline', 'linked/new/base.json', '--update-baseline'], 'Output path must not traverse symbolic links.');
  for (const name of ['link.json', 'hard.json', 'real'])
    fail(['--baseline', name, '--update-baseline'], 'Refusing to write through a link or special file.');
  assert.equal(read('real/target.json'), 'unchanged');
  assert.deepEqual(fs.readdirSync(file('real')), ['target.json']);
  fail(['--baseline', 'base.json/child.json', '--update-baseline'], 'Cannot write the baseline. Check the path and its permissions.');

  // A failed scan leaves the existing file as it is.
  const before = read('base.json');
  write('tests/a.spec.ts', '');
  assert.equal(run(...update).status, 2);
  assert.equal(read('base.json'), before);
});

test('a refused output directory leaves the baseline unchanged', t => {
  const { file, write, read, run } = project(t);
  assert.equal(run(...update).status, 0);
  const before = read('base.json');
  write('tests/a.spec.ts', spec(wait));
  write('real/e2e-analyzer.json', 'unchanged');
  fs.symlinkSync(file('real'), file('linked'));
  fs.symlinkSync(file('missing'), file('dangling'));
  write('hard/a.txt', '');
  fs.linkSync(file('hard/a.txt'), file('hard/e2e-analyzer.html'));
  for (const out of ['linked', 'linked/new', 'dangling', 'hard', 'base.json', 'base.json/new']) {
    const { status, stdout } = run(...update, '--out', out);
    assert.deepEqual([status, stdout, read('base.json')], [2, '', before], out);
  }
  assert.equal(read('real/e2e-analyzer.json'), 'unchanged');
  assert.equal(run(...update, '--out', 'new/out').status, 0);
  assert.notEqual(read('base.json'), before);
  assert.deepEqual(fs.readdirSync(file('new/out')).sort(), ['e2e-analyzer.html', 'e2e-analyzer.json']);
});

test('JSON output stays valid while a baseline is written', t => {
  const { run } = project(t);
  const result = run('--json', ...update);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).baseline, {
    file: 'base.json', totals: { error: 0, warning: 0, info: 0 }, increased: [], outdated: 0,
  });
});

test('the terminal limits the increased entries, and the HTML page shows and escapes all of them', () => {
  const increased = Array.from({ length: 7 }, (_, i) =>
    ({ file: '<b>' + i + '.spec.ts', rule: 'fixed-wait', severity: 'warning', count: i + 2, known: 1 }));
  increased.push({ file: 'playwright.config.ts', reason: dynamic, severity: 'warning', count: 1, known: 0 });
  const data = { version: '0.1.0', files: 1, importedFiles: 0, declarations: 1, configs: [], findings: [], warnings: [], runtime: null,
    totals: { error: 0, warning: 9, info: 0 },
    baseline: { file: '<i>.json', totals: { error: 0, warning: 8, info: 0 }, increased, outdated: 3 } };
  const text = terminal(data);
  assert.equal(text.match(/ in the baseline$/gm).length, 5);
  assert.match(text, /\n  \+3 more\. Use --json or --out for all entries\.\n  3 baseline entries exceed/);
  const page = html(data);
  assert.match(page, /<h2>Baseline<\/h2><p>&lt;i&gt;\.json<\/p><p>Not in the baseline: 0 errors · 8 warnings · 0 notes<\/p>/);
  assert.match(page, /Outdated entries: 3/);
  assert.match(page, /<th>Level<\/th><th>Finding<\/th><th>Count<\/th><th>File<\/th>/);
  assert.equal(page.match(/ in the baseline<\/td>/g).length, 8);
  assert.ok(page.includes('<td>' + dynamic + '</td><td>1 found, 0 in the baseline</td><td>playwright.config.ts</td>'));
  assert.doesNotMatch(page, /<b>|<i>/);
});
