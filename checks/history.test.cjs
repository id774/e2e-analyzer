// history.test.cjs: Tests of the comparison with earlier runs.
//
// Description:
// Verifies how the reports of several runs are read, matched, and compared, and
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

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const outcomes = { P: ['expected', 'passed'], F: ['unexpected', 'failed'], S: ['skipped'], K: ['flaky', 'failed', 'passed'] };
// An outcome is P, F, S, or K for a flaky test, or the duration of a test that passed.
function spec(id, outcome, { line = 1, project = 'web' } = {}) {
  const [status, ...results] = outcomes[outcome] ?? outcomes.P;
  const duration = typeof outcome === 'number' ? outcome : 100;
  return { id, file: 'a.spec.ts', line, tests: [{ projectName: project, status, results: results.map(item => ({ status: item, duration })) }] };
}
const report = (minute, ...specs) => JSON.stringify({ suites: [{ specs }],
  stats: { startTime: new Date(Date.UTC(2020, 0, 1, 0, minute)).toISOString(), duration: 1 } });

function project(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, contents) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), contents);
  };
  fs.mkdirSync(file('runs'));
  const run = (...args) => spawnSync(process.execPath, [cli, '--input', 'run.json', '--history', 'runs', ...args], { cwd: root, encoding: 'utf8' });
  const compare = () => {
    const result = run('--json');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).history;
  };
  // Each sequence contains the outcomes of one test from the first run to the current one.
  function sequences(tests) {
    fs.rmSync(file('runs'), { recursive: true });
    fs.mkdirSync(file('runs'));
    const entries = Object.entries(tests), last = Math.max(...entries.map(([, list]) => list.length)) - 1;
    for (let i = 0; i <= last; i++) {
      const specs = entries.map(([id, list], line) => [id, list[i - last + list.length - 1], line + 1])
        .filter(([, outcome]) => outcome !== undefined).map(([id, outcome, line]) => spec(id, outcome, { line }));
      write(i === last ? 'run.json' : `runs/${9 - i}.json`, report(i, ...specs));
    }
    return compare();
  }
  return { root, file, write, run, compare, sequences };
}
const states = history => history.failures.map(item => [item.line, item.state, item.runs]);

test('T21 distinguishes new, continuing, and undetermined failures', t => {
  const { write, compare, sequences } = project(t);
  const history = sequences({ continuing: 'PPPFFF', undetermined: 'F', recent: 'FFFFPF', flaky: 'PPPPKF', skipped: 'PPFFSF', always: 'FFFFFF', passed: 'PPPPPP' });
  assert.deepEqual(states(history), [[3, 'new', 1], [4, 'new', 1], [1, 'continuing', 3], [5, 'continuing', 3], [6, 'continuing', 6], [2, 'undetermined', 1]]);
  assert.deepEqual([history.runs, history.tests, history.notCompared], [5, 6, 1]);
  assert.deepEqual(history.failures[0], { file: 'a.spec.ts', line: 3, project: 'web', symptom: 'Failure', state: 'new', runs: 1 });

  // The ID identifies a test after its line changed. The project is a part of the identity.
  sequences({ moved: 'PP' });
  write('run.json', report(5, spec('moved', 'F', { line: 40 }), spec('moved', 'F', { line: 41, project: 'mobile' })));
  assert.deepEqual(states(compare()), [[40, 'new', 1], [41, 'undetermined', 1]]);
});

test('does not compare a test without a unique ID', t => {
  const { write, compare } = project(t);
  write('runs/1.json', report(1, spec(undefined, 'P'), spec('twice', 'P'), spec('earlier', 'P'), spec('earlier', 'P')));
  write('run.json', report(2, spec(undefined, 'F', { line: 1 }), spec('twice', 'F', { line: 2 }), spec('twice', 'K', { line: 3 }),
    spec('earlier', 'F', { line: 4 }), spec('gone', 'S', { line: 5 })));
  const history = compare();
  assert.deepEqual(states(history), [[1, 'undetermined', 1], [2, 'undetermined', 1], [4, 'undetermined', 1]]);
  assert.deepEqual([history.tests, history.notCompared, history.unstable, history.slower], [0, 4, [], null]);
});

test('T22 calculates rates only from five or more observations', t => {
  const { sequences } = project(t);
  const history = sequences({ four: 'PSPKP', five: 'PFKPP', stable: 'PPPPP', failing: 'FFFFF' });
  const common = { file: 'a.spec.ts', project: 'web' };
  assert.deepEqual(history.unstable, [
    { ...common, line: 2, observed: 5, failed: 1, flaky: 1, failureRate: 0.2, flakyRate: 0.2 },
    { ...common, line: 1, observed: 4, failed: 0, flaky: 1, failureRate: null, flakyRate: null },
  ]);
});

test('T23 reports a duration that is clearly longer than the median of five earlier runs', t => {
  const { sequences } = project(t);
  const past = [1000, 2000, 2000, 2000, 9000], quick = [100, 100, 100, 100, 100];
  const history = sequences({ slower: [...past, 3000], almost: [...past, 2999], short: [...quick, 900], four: ['S', 1, 1, 1, 1, 9000],
    even: [1, 1000, 1000, 2000, 2000, 3000, 9000], retried: [...past, 'K'], unsteady: [1, 1, 1, 1, 'K', 9000] });
  assert.deepEqual(history.slower.map(({ line, durationMs, medianMs }) => [line, durationMs, medianMs]), [[5, 9000, 1500], [1, 3000, 2000]]);
  assert.equal(sequences({ four: [1, 1, 1, 1, 9000] }).slower, null);
  assert.deepEqual(sequences({ same: [1, 1, 1, 1, 1, 1] }).slower, []);
});

test('T24 reads only the earlier Playwright reports in the directory', t => {
  const { root, file, write, run, compare } = project(t);
  write('run.json', report(5, spec('a', 'F')));
  const empty = run('--fail-on', 'none');
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /\n\nComparison with 0 earlier runs\nFailures without an earlier result\n  a\.spec\.ts:1  web  Failure\n/);
  assert.equal(compare().runs, 0);
  write('runs/1.json', report(1, spec('a', 'P')));
  write('runs/other.json', '{"numTotalTests": 1}');
  write('runs/null.json', 'null');
  write('runs/deep/2.json', '{');
  write('runs/.hidden.json', '{');
  write('runs/notes.txt', '{');
  fs.symlinkSync(file('runs/notes.txt'), file('runs/link.json'));
  fs.renameSync(file('run.json'), file('runs/5.json'));
  fs.linkSync(file('runs/5.json'), file('run.json'));
  assert.equal(compare().runs, 1);
  const inside = spawnSync(process.execPath, [cli, '--json', '--input', 'runs/5.json', '--history', 'runs'], { cwd: root, encoding: 'utf8' });
  const { history } = JSON.parse(inside.stdout);
  assert.deepEqual([history.directory, history.runs, states(history)], ['runs', 1, [[1, 'new', 1]]]);
  const outside = spawnSync(process.execPath, [cli, '--json', '--input', 'run.json', '--history', 'runs', 'runs/deep'], { cwd: root, encoding: 'utf8' });
  assert.equal(JSON.parse(outside.stdout).history.directory, 'runs');
});

test('accepts the standard report and the bundled reporter, and does not change the exit code', t => {
  const { write, run } = project(t);
  const recorded = JSON.parse(report(1, spec('a', 'P')));
  recorded.suites = [{ title: 'E2E Analyzer', specs: recorded.suites[0].specs }];
  write('runs/1.json', JSON.stringify(recorded));
  const standard = JSON.parse(report(2, spec('a', 'K')));
  standard.suites = [{ file: 'a.spec.ts', specs: [], suites: standard.suites }];
  write('run.json', JSON.stringify(standard));
  const { history, totals } = JSON.parse(run('--json').stdout);
  assert.deepEqual([history.tests, history.unstable.length, totals], [1, 1, { error: 0, warning: 1, info: 0 }]);
  assert.deepEqual([run('--fail-on', 'error').status, run('--fail-on', 'warning').status], [0, 1]);
});

test('the terminal shows five entries of each list, and the HTML page shows all of them', t => {
  const { file, run, sequences } = project(t);
  sequences(Object.fromEntries([...Array.from({ length: 7 }, (_, i) => ['new' + i, 'PPPPPF']), ['old', 'PPPFFF'], ['none', 'F'],
    ['slow', [1, 1, 1, 1, 1, 5000]], ['rare', 'KP']]));
  const { stdout, stderr } = run('--out', 'out');
  assert.ok(stdout.includes('\n\nComparison with 5 earlier runs\nNew failures\n  a.spec.ts:1  web  Failure\n'), stdout + stderr);
  for (const part of ['  +2 more. Use --json or --out for all failures.\nContinuing failures\n  a.spec.ts:8  web  Failure  3 failed runs in a row\n',
    'Failures without an earlier result\n  a.spec.ts:9  web  Failure\nUnstable tests\n',
    '  a.spec.ts:8  web  3 failed and 0 flaky of 6 runs  50% failed · 0% flaky\n', '  +4 more. Use --json or --out for all unstable tests.\n',
    'Slower tests\n  5.00 s  median 0.00 s  a.spec.ts:10  web\n']) assert.ok(stdout.includes(part), part + stdout);
  const page = fs.readFileSync(file('out/e2e-analyzer.html'), 'utf8');
  assert.match(page, /<h2>Comparison with 5 earlier runs<\/h2>/);
  assert.equal(page.match(/<td>1<\/td><td>web<\/td><td>Failure<\/td>/g).length, 8);
  assert.equal(page.match(/<td>50% failed · 0% flaky<\/td>|<td>17% failed · 0% flaky<\/td>|<td>rate not determined<\/td>/g).length, 9);

  sequences({ a: 'KP' });
  const short = run().stdout;
  assert.match(short, /\nComparison with 1 earlier run\nUnstable tests\n  a\.spec\.ts:1  web  0 failed and 1 flaky of 2 runs  rate not determined\n/);
  assert.ok(short.endsWith('Slower tests: not determined. At least 5 earlier passing runs are needed.\n'));
});

const invalid = 'Cannot read a report in the --history directory. Check the JSON format and 64 MiB limit.';
const times = 'The reports for --history must have different start times, and the current report must be the latest.';

test('T25 refuses unusable reports of earlier runs without writing a file', t => {
  const { root, file, write, run } = project(t);
  const fail = (message, result = run('--out', 'out', '--baseline', 'base.json', '--update-baseline', '--annotate')) => {
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'E2E Analyzer: ' + message + '\n']);
    for (const name of ['out', 'base.json']) assert.equal(fs.existsSync(file(name)), false);
  };
  const other = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  write('run.json', report(5, spec('a', 'P')));
  fail('Check the paths. See --help.', other('--input', 'run.json', '--history', ''));
  fail('--history can be given only once.', run('--history', 'runs'));
  fail('--history cannot be combined with --no-report.', other('--history', 'runs', '--no-report'));
  fail('--history needs one report of the current run. Use --input.', other('--history', 'runs'));
  write('results.json', report(5, spec('a', 'P')));
  write('report.json', report(6, spec('a', 'P')));
  fail('--history needs one report of the current run. Use --input.', other('--history', 'runs'));
  for (const dir of ['missing', 'run.json']) fail('Cannot read the --history directory.', other('--input', 'run.json', '--history', dir));

  for (const content of ['{', '{"suites": []}', '{"suites": [{}]}', '{}' + ' '.repeat(64 * 1024 * 1024)]) {
    write('runs/1.json', content);
    fail(invalid);
  }
  const old = JSON.parse(report(1, spec('a', 'P')));
  for (const stats of [undefined, {}, { startTime: 'yesterday' }, { startTime: null }, { startTime: 5 }]) {
    write('runs/1.json', JSON.stringify({ ...old, stats }));
    fail(times);
  }
  for (const minute of [5, 6]) {
    write('runs/1.json', report(minute, spec('a', 'P')));
    fail(times);
  }
  write('runs/1.json', report(1, spec('a', 'P')));
  write('runs/2.json', report(1, spec('a', 'P')));
  fail(times);
  fs.rmSync(file('runs/2.json'));
  assert.equal(run().status, 0);
  write('run.json', JSON.stringify({ ...old, stats: {} }));
  fail(times);

  write('run.json', report(500, spec('a', 'P')));
  for (let i = 2; i <= 100; i++) write(`runs/${i}.json`, report(i, spec('a', 'P')));
  assert.equal(run().status, 0);
  write('runs/101.json', '{}');
  fail('The --history directory contains more than 100 JSON files.');
});

test('T31 no name, message, ID, or path from a report reaches an output', t => {
  const { root, file, write, run } = project(t);
  const marker = 'PRIVATE-MARKER';
  const secret = (minute, status) => {
    const result = { status, duration: 5000, error: { message: marker + ' expect(locator).toBeVisible() failed\nLocator: ' + marker }, errors: [],
      steps: [{ category: 'pw:api', title: 'Wait for timeout ' + marker, duration: 5, location: { file: '/' + marker + '/a.spec.ts', line: 2, column: 1 } }] };
    const tests = [{ projectName: 'token=' + marker, status: status === 'failed' ? 'unexpected' : 'expected', results: [result] }];
    return JSON.stringify({ suites: [{ title: marker, specs: [{ id: marker, title: marker, file: '/' + marker + '/a.spec.ts', line: 2, tests },
      { id: marker + 2, title: marker, file: '<script>.spec.ts', line: 2, tests: [{ ...tests[0], projectName: '' }] }] }],
    stats: { startTime: new Date(Date.UTC(2020, 0, 1, 0, minute)).toISOString() } });
  };
  write('<script>.spec.ts', "import { test } from '@playwright/test';\ntest('" + marker + "', async ({ page }) => {\n  await page.goto('/" + marker + "');\n});\n");
  write('playwright.config.ts', "export default { use: { baseURL: 'https://" + marker + "' }, retries: 3 };");
  write('changes.diff', '--- /dev/null\n+++ b/<script>.spec.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n');
  for (let i = 1; i <= 5; i++) write(`runs/${i}.json`, secret(i, 'passed'));
  write('run.json', secret(9, 'failed'));
  const options = ['--diff', 'changes.diff', '--baseline', 'base.json', '--update-baseline'];
  const text = run(...options, '--out', 'out', '--annotate'), json = run(...options, '--json');
  assert.deepEqual([text.status, json.status], [0, 0], text.stderr + json.stderr);
  const data = JSON.parse(json.stdout);
  assert.deepEqual([data.settings.length, data.related.items.length, data.history.failures.length, data.diff.findings.length], [3, 1, 2, 1]);
  const page = fs.readFileSync(file('out/e2e-analyzer.html'), 'utf8');
  for (const output of [text.stdout, json.stdout, page, fs.readFileSync(file('out/e2e-analyzer.json'), 'utf8'), fs.readFileSync(file('base.json'), 'utf8')]) {
    assert.doesNotMatch(output, /PRIVATE|MARKER/);
    assert.ok(!output.includes(root));
  }
  assert.doesNotMatch(page, /<script>/);
});
