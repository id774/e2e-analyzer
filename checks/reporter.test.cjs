const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Reporter = require('../lib/reporter.cjs');
const { analyze } = require('../lib/analyze.cjs');
const { inspectResults } = require('../lib/inspect-results.cjs');

test('リトライは同じテストの試行としてまとめ、環境変数なしでも出力する', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  const saved = process.env.E2E_ANALYZER_REPORT;
  delete process.env.E2E_ANALYZER_REPORT;
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
    if (saved !== undefined) process.env.E2E_ANALYZER_REPORT = saved;
  });
  const outputFile = path.join(dir, 'nested', 'report.json');
  const reporter = new Reporter({ outputFile });
  let ok = false;
  const location = { file: path.resolve('e2e/flaky.spec.ts'), line: 7, column: 1 };
  const flaky = { id: 'id-1', title: 'flaky', location, expectedStatus: 'passed', ok: () => ok, parent: { project: () => ({ name: 'web' }) } };
  const attempt = { duration: 5, startTime: new Date(0), steps: [], errors: [] };
  reporter.onTestEnd(flaky, { ...attempt, status: 'failed', retry: 0, errors: [{ message: 'boom' }] });
  ok = true;
  reporter.onTestEnd(flaky, { ...attempt, status: 'passed', retry: 1 });
  reporter.onEnd({ status: 'passed', startTime: new Date(0), duration: 10 });

  const report = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
  assert.equal(report.suites[0].specs.length, 1);
  assert.equal(report.suites[0].specs[0].ok, true);
  const { tests, attempts, retries } = analyze(report);
  assert.deepEqual({ tests, attempts, retries }, { tests: 1, attempts: 2, retries: 1 });
  const { flaky: count, slowest } = inspectResults(report);
  assert.equal(count, 1);
  assert.deepEqual(slowest, [{ file: 'e2e/flaky.spec.ts', line: 7, project: 'web', durationMs: 10 }]);
});
