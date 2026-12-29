// results.test.cjs: Tests of verdicts and statistics.
//
// Description:
// Verifies statistics, run planning, verdicts, and report escaping.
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
//      Verify that a deleted run does not withhold the result of the others.
//      Verify a run without references and a report with a byte order mark.
//      Verify that the usage message names the actual command.
// v1.0 2026-12-28
//      Initial release.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { difference, stats, verdict } = require('../lib/results.cjs');
const { schedule } = require('../lib/measure.cjs');
const { render } = require('../lib/report.cjs');
const { analyze } = require('../lib/analyze.cjs');
const { compatible, diagnose, publish } = require('../lib/output.cjs');

test('median, spread, missing values, negative savings, and division by zero', () => {
  assert.deepEqual(stats([20, 40, 10, 30, 100]), { n: 5, min: 10, max: 100, median: 30 });
  assert.equal(stats([0, null, 20, NaN]).median, 10);
  assert.equal(stats([]).median, null);
  assert.deepEqual(difference(20, 30), { ms: -10, percent: -50 });
  assert.equal(difference(0, 30).percent, null);
  assert.equal(difference(null, 30), null);
});

test('warm-up and measured runs are separated, and the starting method rotates', () => {
  const plan = schedule({ mode: 'bench', warmup: 1, runs: 5 });
  assert.equal(plan.length, 18);
  assert.equal(plan.filter(e => e.stage === 'warmup').length, 3);
  assert.equal(plan.slice(3).map(e => e.method[0]).join(''), 'slflfsfslslflfs');
  assert.equal(schedule({ mode: 'faults' }).length, 18);
});

const entry = { method: 'fork', bug: 'cart', exitCode: 1, browser: 'chromium', elapsedMs: 3 };
const mismatch = { id: 'C01', check: 'CHECK_CART', expected: 1, actual: 2, phase: 'setup' };
function fixture(message, status = 'failed', title = 'C01') {
  const result = { retry: 0, status, errors: message ? [{ message }] : [] };
  const spec = { title, tests: [{ projectName: 'fork', expectedStatus: 'passed', results: [result] }] };
  return { suites: [{ specs: [spec] }], stats: { status } };
}
const fault = extra => fixture('Error: MISMATCH ' + JSON.stringify({ ...mismatch, ...extra }));

test('a fault counts only when the case ID, check, both values, and phase match', () => {
  assert.equal(verdict(entry, fault()).outcome, 'detected-in-setup');
  for (const other of [{ id: 'C02' }, { check: 'CHECK_TOTAL' }, { expected: 2 }, { actual: 3 }, { phase: 'case' }])
    assert.equal(verdict(entry, fault(other)).outcome, 'execution-error');
  const wrongId = fault();
  wrongId.suites[0].specs[0].title = 'C010';
  assert.equal(verdict(entry, wrongId).outcome, 'execution-error');
});

test('a passing fault run is missed, and unrelated failures or missing data are execution errors', () => {
  const pass = fixture(null, 'passed');
  assert.equal(verdict({ ...entry, exitCode: 0 }, pass).outcome, 'missed');
  for (const r of [pass, undefined, { suites: [] }, { suites: [{ specs: [] }] }, fixture('TypeError'),
    fixture('ECONNRESET'), fixture('browser failed'), fixture('timeout', 'timedOut'), fixture('MISMATCH {bad}')])
    assert.equal(verdict(entry, r).outcome, 'execution-error');
});

test('external JSON is escaped, and different run environments are separated', () => {
  const html = render({ diagnosis: analyze(fixture('<img onerror=alert(1)>', 'failed', '<script>')) });
  assert.doesNotMatch(html, /<script>|<img/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  const run = { environment: { code: 'one' }, options: { latencyMs: 120, workers: 1 } };
  assert.equal(compatible(run, run), true);
  assert.equal(compatible(run, { ...run, environment: { code: 'two' } }), false);
  assert.equal(compatible(run, { ...run, options: { ...run.options, latencyMs: 0 } }), false);
});

test('a fixed wait with no configured value shows the measured average', () => {
  const report = fixture(null, 'passed');
  report.suites[0].specs[0].tests[0].results[0].steps = [
    { title: 'Wait for timeout', category: 'pw:api', duration: 302, location: { file: 'a.spec.js', line: 4 } }];
  const html = render({ diagnosis: analyze(report) });
  assert.match(html, /Measured average: 0\.302 s/);
  assert.doesNotMatch(html, /Configured total/);
});

test('a run without references and a report with a byte order mark can be analyzed', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  t.mock.method(console, 'log', () => {});
  const file = (...names) => path.join(root, ...names);
  for (const [mode, key, heading] of [['faults', 'validation', 'Fault test results'], ['bench', 'benchmark', 'Checkout test run time']]) {
    fs.mkdirSync(file(mode));
    fs.writeFileSync(file(mode, 'run.json'),
      JSON.stringify({ id: mode, options: { mode, warmup: 0, runs: 1, latencyMs: 0, workers: 1 }, environment: {}, entries: [] }));
    diagnose(file(mode), file('out'));
    const summary = JSON.parse(fs.readFileSync(file('out', 'summary.json'), 'utf8'));
    assert.deepEqual(Object.keys(summary), [key]);
    assert.equal(summary[key].ok, false);
    assert.ok(fs.readFileSync(file('out', 'index.html'), 'utf8').includes(`<h1>${heading}</h1>`));
  }
  fs.writeFileSync(file('report.json'), '\uFEFF' + JSON.stringify(fixture(null, 'passed')));
  diagnose(file('report.json'), file('out'));
  assert.equal(JSON.parse(fs.readFileSync(file('out', 'summary.json'), 'utf8')).diagnosis.tests, 1);
});

test('runs that were deleted are left out of the combined result', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  t.mock.method(console, 'log', () => {});
  const dir = path.join(root, 'new'), out = path.join(root, 'out');
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), JSON.stringify(data));
  };
  const saved = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  write('old/refs.json', { benchmark: 'gone', zero: 'old' });
  write('old/run.json', { id: 'old', options: { mode: 'bench', latencyMs: 0, workers: 1 }, environment: {}, entries: [] });
  write('new/run.json', { id: 'new', options: { mode: 'faults', latencyMs: 120, workers: 1 }, environment: {}, entries: [] });
  fs.symlinkSync('old', path.join(root, 'latest'), 'dir');
  publish(dir);
  assert.deepEqual(saved('new/refs.json'), { zero: 'old', validation: 'new' });
  assert.equal(fs.readlinkSync(path.join(root, 'latest')), 'new');

  fs.rmSync(path.join(root, 'old'), { recursive: true });
  diagnose(dir, out);
  assert.deepEqual(Object.keys(saved('out/summary.json')), ['validation']);
  // The run itself is never left out.
  fs.renameSync(dir, path.join(root, 'renamed'));
  assert.throws(() => diagnose(path.join(root, 'renamed'), out), { code: 'ENOENT' });
  write('renamed/refs.json', { validation: '../new' });
  assert.throws(() => diagnose(path.join(root, 'renamed'), out), /Invalid run reference/);
});

test('the usage message names the command that exists', () => {
  for (const args of [[], ['--help'], ['unknown']]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.resolve(__dirname, '../cli.cjs'), ...args], { encoding: 'utf8' });
    assert.deepEqual([status, stdout, stderr], [1, '', 'E2E Analyzer: Usage: node cli.cjs analyze --input <dir|report.json> --out <dir>, ' +
      'or node cli.cjs demo|bench|faults [options]\n']);
  }
});
