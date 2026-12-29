// inspect-results.test.cjs: Tests of the report summary.
//
// Description:
// Verifies outcome counting, failure grouping, flaky tests, and path handling.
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
//      Verify the list of flaky tests and its output, and the symptoms of
//      assertions and strict locator violations.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectResults } = require('../lib/inspect-results.cjs');
const { describe, terminal, html } = require('../lib/scan-report.cjs');

const attempt = (status, duration = 10) => ({ status, duration });
const failure = (message, location) => ({
  ...attempt('failed'), error: { message, location }, errors: [{ message }],
});
const report = (...tests) => ({
  suites: [{ file: 'tests/auth.spec.ts', suites: [{ specs: [{ line: 7, tests }] }] }],
});

test('project outcomes, expected failures and flaky retries are counted separately', () => {
  const input = report(
    { projectName: 'Firefox', status: 'flaky', results: [attempt('failed', 65), attempt('passed', 25)] },
    { projectName: 'Chromium', expectedStatus: 'failed', results: [attempt('failed')] },
    { expectedStatus: 'failed', results: [attempt('passed', 15)] },
    { status: 'skipped', results: [attempt('skipped')] },
    { results: [] },
    { results: [attempt('interrupted')] },
    { results: [attempt('failed'), attempt('timedOut', 17)] },
    { results: [attempt('timedOut'), attempt('passed')] },
  );
  input.stats = { duration: 250.5 };
  const { groups, slowest, ...total } = inspectResults(input);
  assert.deepEqual(total, {
    tests: 8, attempts: 10, passed: 1, failed: 2, flaky: 2, skipped: 3, retries: 3,
    wallMs: 250.5, runnerErrors: 0, flakyTests: [
      { file: 'tests/auth.spec.ts', line: 7, project: 'Firefox', retries: 1, symptom: 'Failure' },
      { file: 'tests/auth.spec.ts', line: 7, project: 'unknown', retries: 1, symptom: 'Timeout' },
    ],
  });
  assert.deepEqual(groups.map(g => g.symptom), ['Unexpected pass', 'Timeout']);
  assert.deepEqual(slowest.map(r => r.durationMs), [90, 27, 20, 15, 10]);
  assert.deepEqual(slowest[0], { file: 'tests/auth.spec.ts', line: 7, project: 'Firefox', durationMs: 90 });
});

test('similar locator assertions are grouped across files, not across selectors or retries', () => {
  const msg = locator => "Error: \x1b[1mexpect(locator).\x1b[0mtoBeVisible() failed\n\nLocator: getByTestId('" + locator + "')\nExpected: visible";
  const input = { suites: [{ specs: ['checkout', 'other', 'checkout'].map((target, i) => ({
    file: 'e2e/demo' + i + '.test.js', line: i + 2, tests: [{
      status: 'unexpected', results: [failure(msg('first')), failure(msg(target))],
    }],
  })) }] };
  const result = inspectResults(input);
  assert.equal(result.retries, 3);
  assert.deepEqual(result.groups, [
    { symptom: 'Assertion: toBeVisible', count: 2, locations: ['e2e/demo0.test.js:2', 'e2e/demo2.test.js:4'] },
    { symptom: 'Assertion: toBeVisible', count: 1, locations: ['e2e/demo1.test.js:3'] },
  ]);
  assert.equal(inspectResults(report({ results: [attempt('passed')] })).groups.length, 0);
});

test('a failure is named after its assertion or its strict locator violation', () => {
  const wait = '\n\nLocator:  locator(\'p\')\nExpected: "b"\nReceived: "a"\nTimeout:  300ms';
  for (const [message, symptom] of [
    ['Error: expect(locator).toHaveClass(expected) failed' + wait, 'Assertion: toHaveClass'],
    ['Error: expect(locator).not.toBeFocused() failed' + wait, 'Assertion: toBeFocused'],
    ['Error: expect(received).toHaveLength(expected)\n\nExpected: "timeout"', 'Assertion: toHaveLength'],
    ['Error: expect(received).resolves.toBe(expected)', 'Assertion: toBe'],
    ['Error: expect(received).rejects.not.toThrow()', 'Assertion: toThrow'],
    ["Error: expect(locator).toBeVisible() failed\n\nLocator: locator('p')\nExpected: visible\n" +
      "Error: strict mode violation: locator('p') resolved to 2 elements:", 'Strict locator violation'],
    ['Error: expect(received).toBeSecret(expected)', 'Failure'],
  ]) assert.equal(inspectResults(report({ results: [failure(message)] })).groups[0].symptom, symptom, message);
});

test('shared stack frames group failures, but missing evidence keeps unknowns separate', () => {
  const shared = () => ({ results: [{
    ...attempt('failed'), error: { message: 'Something failed', stack: 'Error: failed\n    at login (/root/support/auth.ts:8:13)' },
  }] });
  const timeout = line => ({ results: [failure('TimeoutError: page.waitForFunction: Timeout 10000ms exceeded.', { file: 'one.ts', line })] });
  const unknown = () => ({ results: [attempt('failed')] });
  const { groups } = inspectResults(report(shared(), shared(), unknown(), unknown(), timeout(1), timeout(2)));
  assert.deepEqual(groups.map(g => g.count), [2, 1, 1, 1, 1]);
  assert.equal(groups[3].symptom, 'Timeout: page.waitForFunction');
});

test('a test timeout is described by the call that was still waiting', () => {
  const limit = { message: '\x1b[31mTest timeout of 3000ms exceeded.\x1b[39m' };
  const cleanup = { message: 'Error: afterEach failed' };
  const click = { message: "Error: locator.click: Test timeout of 3000ms exceeded.\nCall log:\n  - waiting for getByRole('button')\n\n\n"
    + "  4 |   await expect(page).toHaveURL('/cart');\n> 5 |   await button.click();\n    |                ^\n" };
  const visible = { message: "Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId('total')\nExpected: visible" };
  const described = { message: visible.message.replace('Error: ', 'Error: The total must be shown\n\n') };
  const settled = { message: visible.message + '\nTimeout: 300ms' };
  const timedOut = (line, ...errors) => ({ file: 'a.spec.ts', line, tests: [{
    results: [{ ...attempt('timedOut'), error: errors[0], errors }],
  }] });
  const { groups } = inspectResults({ suites: [{ specs: [
    timedOut(1, limit, click), timedOut(2, limit, cleanup, click), timedOut(3, limit, visible),
    timedOut(4, limit), timedOut(5, limit, cleanup), timedOut(6, limit, settled), timedOut(7, limit, described),
  ] }] });
  assert.deepEqual(groups.map(g => [g.symptom, g.locations]), [
    ['Timeout: locator.click', ['a.spec.ts:1', 'a.spec.ts:2']],
    ['Assertion: toBeVisible', ['a.spec.ts:3', 'a.spec.ts:7']],
    ['Timeout', ['a.spec.ts:4']],
    ['Timeout', ['a.spec.ts:5']],
    ['Timeout', ['a.spec.ts:6']],
  ]);
});

const flakyReport = () => {
  const visible = failure("Error: expect(locator).toBeVisible() failed\n\nLocator: getByText('sensitive-value')");
  const click = { ...failure('TimeoutError: locator.click: Timeout 100ms exceeded. sensitive-value'), status: 'timedOut' };
  const flaky = (file, line, projectName, ...results) => ({
    title: 'sensitive-value', file, line, tests: [{ projectName, status: 'flaky', results }],
  });
  return { suites: [{ specs: [
    flaky('a.spec.ts', 3, 'chromium', visible, attempt('passed')),
    flaky('b.spec.ts', 9, 'firefox', visible, click, attempt('passed')),
    flaky('/root/sensitive-value/c.spec.ts', 5, 'token=sensitive-value', visible, attempt('interrupted'), attempt('passed')),
    flaky('d.spec.ts', 1, 'chromium', visible, attempt('passed')),
  ] }] };
};

test('flaky tests are listed by retries with the symptom of the last unexpected attempt', () => {
  const result = inspectResults(flakyReport());
  assert.equal(result.flaky, 4);
  assert.deepEqual(result.flakyTests, [
    { file: 'b.spec.ts', line: 9, project: 'firefox', retries: 2, symptom: 'Timeout: locator.click' },
    { file: 'c.spec.ts', line: 5, project: 'unknown', retries: 2, symptom: 'Assertion: toBeVisible' },
    { file: 'a.spec.ts', line: 3, project: 'chromium', retries: 1, symptom: 'Assertion: toBeVisible' },
    { file: 'd.spec.ts', line: 1, project: 'chromium', retries: 1, symptom: 'Assertion: toBeVisible' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /sensitive-value|\/root|token=/);
});

test('flaky tests appear in the terminal and HTML output only when there are any', () => {
  const data = report => describe({ files: 0, importedFiles: 0, declarations: 0, configs: [], findings: [], warnings: [],
    report: 'run.json', runtime: inspectResults(report) }, '0.1.0');
  const input = flakyReport();
  const text = terminal(data(input));
  assert.ok(text.includes('Flaky tests\n  2 retries  b.spec.ts:9  firefox  Timeout: locator.click\n'), text);
  assert.ok(text.includes('\n  1 retry  a.spec.ts:3  chromium  Assertion: toBeVisible\n'), text);
  assert.ok(text.indexOf('Flaky tests') < text.indexOf('Slowest tests'));
  assert.doesNotMatch(text, /more\. Use/);
  assert.ok(html(data(input)).includes('<td>2</td><td>firefox</td><td>Timeout: locator.click</td><td>b.spec.ts:9</td>'));

  input.suites[0].specs.push(...flakyReport().suites[0].specs.slice(0, 3));
  assert.match(terminal(data(input)), /\n  \+2 more\. Use --json or --out for all flaky tests\.\n/);
  const page = html(data(input));
  assert.equal(page.match(/<td>[12]<\/td><td>(?:chromium|firefox|unknown)<\/td>/g).length, 7);
  assert.match(page, /<h3>Flaky tests<\/h3>/);
  assert.doesNotMatch(text + page, /sensitive-value/);

  for (const render of [terminal, html])
    assert.doesNotMatch(render(data(report({ results: [attempt('passed')] }))), /Flaky tests/);
});

test('ordinary source file names are kept so that failures can be located', () => {
  const files = ['e2e/password-reset.spec.ts', 'e2e/token/refresh.spec.ts', 'e2e/users/[id].spec.ts',
    'e2e/checkout-with-coupon-and-free-shipping.spec.ts'];
  const { slowest } = inspectResults({ suites: [{ specs: files.map(file => ({ file, tests: [{ results: [attempt('passed')] }] })) }] });
  assert.deepEqual(slowest.map(r => r.file), files);
  const unsafe = inspectResults({ suites: [{ specs: [{ file: 'e2e/a\u202e.spec.ts', tests: [{ results: [attempt('passed')] }] }] }] });
  assert.equal(unsafe.slowest[0].file, 'unknown');
});

test('no free-form errors, absolute paths, file traversals, urls or test names reach the summary', () => {
  const secret = 'sensitive-value';
  const files = ['/root/sensitive-value/order.spec.mts', 'C:\\sensitive-value\\test.js',
    '../../sensitive-value/auth.spec.ts', 'https://sensitive-value.example.com/test.ts'];
  const input = { suites: [{ specs: files.map(file => ({
    file, title: secret, line: 1, tests: [{
      projectName: 'token=' + secret, results: [{
        ...failure('Error: expect(locator).toBeVisible() failed\nLocator: locator("' + secret + '")'),
        stdout: [{ text: secret }], attachments: [{ body: secret }], steps: [{ title: secret }],
      }],
    }],
  })) }], errors: [{ message: secret }] };
  const result = inspectResults(input);
  assert.equal(result.runnerErrors, 1);
  assert.deepEqual(result.slowest.map(r => r.file), ['order.spec.mts','test.js','auth.spec.ts','unknown']);
  assert.doesNotMatch(JSON.stringify(result), /sensitive-value|\.\.\/|https:|\/root|token=/);
});

test('runner failures, missing durations and invalid reports stay distinct', () => {
  const result = inspectResults({ suites: [], errors: [{ message: 'setup failed' }] });
  assert.equal(result.runnerErrors, 1);
  assert.equal(result.tests, 0);
  assert.equal(result.wallMs, null);
  assert.deepEqual(inspectResults(report({ results: [{status:'failed'}, attempt('passed')] })).slowest, []);
  for (const data of [null, {}, { suites: [] }, { suites: {} }, { suites: [{}] },
    { suites: [], errors: 'oops' }, report(), report({}), report({ results: [null] }),
    report({ results: [attempt('bad')] }), report({status:'wrong',results:[]})]) {
    assert.throws(() => inspectResults(data), /Invalid Playwright JSON report/);
  }
});
