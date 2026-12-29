// reporter.test.cjs: Tests of the reporter.
//
// Description:
// Verifies what lib/reporter.cjs records for attempts, steps, and errors.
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
//      Verify that comments in a message are not mistaken for paths. Verify strict
//      locator violations and the kind of each hook.
// v1.0 2026-12-28
//      Initial release.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Reporter = require('../lib/reporter.cjs');
const { analyze } = require('../lib/analyze.cjs');
const { inspectResults } = require('../lib/inspect-results.cjs');

test('retries are grouped as attempts of one test, and output needs no environment variable', t => {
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

test('keeps the locator and the location that are needed to group failures', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  const saved = process.env.E2E_ANALYZER_REPORT;
  delete process.env.E2E_ANALYZER_REPORT;
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
    if (saved !== undefined) process.env.E2E_ANALYZER_REPORT = saved;
  });
  const outputFile = path.join(dir, 'report.json');
  const reporter = new Reporter({ outputFile });
  const locator = "Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId('total')\nExpected: visible\nReceived: SECRET\nTimeout: 300ms";
  const file = path.resolve('e2e/helper.ts');
  [[locator, 1], [locator, 2], ['Error: boom', 9], ['Error: boom', 9]].forEach(([message, line], i) => reporter.onTestEnd(
    { id: 'id-' + i, title: 'test ' + i, location: { file: path.resolve('e2e/a.spec.ts'), line: i + 1, column: 1 },
      expectedStatus: 'passed', ok: () => false, parent: { project: () => ({ name: 'web' }) } },
    { status: 'failed', retry: 0, duration: 5, startTime: new Date(0), steps: [], errors: [{ message, location: { file, line, column: 3 } }] }));
  reporter.onEnd({ status: 'failed', startTime: new Date(0), duration: 10 });

  const text = fs.readFileSync(outputFile, 'utf8');
  assert.doesNotMatch(text, /SECRET/);
  assert.ok(!text.includes(JSON.stringify(process.cwd()).slice(1, -1)));
  assert.deepEqual(inspectResults(JSON.parse(text)).groups, [
    { symptom: 'Assertion: toBeVisible', count: 2, locations: ['e2e/a.spec.ts:1', 'e2e/a.spec.ts:2'] },
    { symptom: 'Failure', count: 2, locations: ['e2e/a.spec.ts:3', 'e2e/a.spec.ts:4'] },
  ]);
});

test('removes paths from the first line of a message, but not the comment of an assertion', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  const saved = process.env.E2E_ANALYZER_REPORT;
  delete process.env.E2E_ANALYZER_REPORT;
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
    if (saved !== undefined) process.env.E2E_ANALYZER_REPORT = saved;
  });
  const outputFile = path.join(dir, 'report.json');
  for (const [message, expected] of [
    ['expect(received).toBe(expected) // Object.is equality', 'expect(received).toBe(expected) // Object.is equality'],
    ['Cannot open /home/me/a.json // now', 'Cannot open [path] // now'],
    ['Cannot open C:\\Users\\me\\a.json', 'Cannot open [path]'], ['Cannot open //server/share', 'Cannot open [path]'],
    ['at https://shop.test/a', 'at https:[path]'],
  ]) {
    const reporter = new Reporter({ outputFile });
    reporter.onTestEnd({ id: 'a', title: 'a', location: { file: path.resolve('a.spec.ts'), line: 1, column: 1 },
      expectedStatus: 'passed', ok: () => false, parent: { project: () => ({ name: '' }) } },
    { status: 'failed', retry: 0, duration: 5, startTime: new Date(0), steps: [], errors: [{ message }] });
    reporter.onEnd({ status: 'failed', startTime: new Date(0), duration: 10 });
    assert.equal(analyze(JSON.parse(fs.readFileSync(outputFile, 'utf8'))).firstFailure.message, expected);
  }
});

test('keeps the cause of a strict locator violation and the kind of a hook', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyzer-'));
  const saved = process.env.E2E_ANALYZER_REPORT;
  delete process.env.E2E_ANALYZER_REPORT;
  t.after(() => {
    fs.rmSync(dir, { recursive: true });
    if (saved !== undefined) process.env.E2E_ANALYZER_REPORT = saved;
  });
  const outputFile = path.join(dir, 'report.json');
  const file = path.resolve('e2e/a.spec.ts');
  const location = line => ({ file, line, column: 6 });
  const step = (title, category, line, steps = []) => ({ title, category, startTime: new Date(0), duration: 5, steps,
    ...(line ? { location: location(line) } : {}) });
  const outer = { project: () => ({ name: 'web' }), _hooks: [{ type: 'beforeAll', title: 'prepare', location: location(2) }] };
  const inner = { project: () => ({ name: 'web' }), parent: outer, _hooks: [
    { type: 'beforeEach', title: 'open', location: location(4) },
    // A helper registers these hooks, so they have the same position.
    { type: 'beforeAll', title: 'seed', location: location(11) }, { type: 'beforeEach', title: 'reset', location: location(11) },
    { type: 'beforeAll', title: 'both', location: location(12) }, { type: 'beforeEach', title: 'both', location: location(12) },
  ] };
  const steps = [step('Before Hooks', 'hook', 0, [step('prepare', 'hook', 2), step('open', 'hook', 4), step('other', 'hook', 9),
    step('seed', 'hook', 11), step('reset', 'hook', 11), step('both', 'hook', 12)]),
    step('login', 'test.step', 2)];
  const message = "Error: expect(locator).toBeVisible() failed\n\nLocator: locator('b')\nExpected: visible\n" +
    "Error: strict mode violation: locator('b') resolved to 2 elements:\n    1) <b>SECRET</b> aka getByText('SECRET')\n";
  const reporter = new Reporter({ outputFile });
  for (const id of ['one', 'two']) reporter.onTestEnd({ id, title: id, location: location(6), expectedStatus: 'passed', ok: () => false, parent: inner },
    { status: 'failed', retry: 0, duration: 5, startTime: new Date(0), steps, errors: [{ message, location: location(7) }] });
  reporter.onEnd({ status: 'failed', startTime: new Date(0), duration: 10 });

  const text = fs.readFileSync(outputFile, 'utf8'), report = JSON.parse(text);
  assert.doesNotMatch(text, /SECRET/);
  assert.deepEqual(inspectResults(report).groups.map(({ symptom, count }) => [symptom, count]), [['Strict locator violation', 2]]);
  const [before, login] = report.suites[0].specs[0].tests[0].results[0].steps;
  assert.deepEqual(before.steps.map(item => item.kind), ['beforeAll', 'beforeEach', undefined, 'beforeAll', 'beforeEach', undefined]);
  assert.equal('kind' in login, false);
  assert.deepEqual(analyze(report).sharedHooks.map(hook => hook.line), [4, 9, 11, 12]);
});
