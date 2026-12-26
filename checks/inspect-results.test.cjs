'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectResults } = require('../lib/inspect-results.cjs');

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
    wallMs: 250.5, runnerErrors: 0,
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
