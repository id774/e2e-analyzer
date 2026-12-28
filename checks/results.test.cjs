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
// v1.0 2026-12-28
//      Initial release.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { difference, stats, verdict } = require('../lib/results.cjs');
const { schedule } = require('../lib/measure.cjs');
const { render } = require('../lib/report.cjs');
const { analyze } = require('../lib/analyze.cjs');
const { compatible } = require('../lib/output.cjs');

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
