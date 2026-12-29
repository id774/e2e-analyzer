// inspect-results.cjs: Summary of a Playwright JSON report.
//
// Description:
// Counts test outcomes, groups failures by symptom, and lists the flaky and the
// slowest tests without copying free-form reporter text. Also extracts each
// recorded test for the comparison with the source and with earlier runs.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      List the location, retries, and symptom of each flaky test, and extract
//      the recorded tests with their fixed waits. Name every assertion and
//      strict locator violation.
// v1.0 2026-12-28
//      Initial release.

'use strict';

const { stripVTControlCharacters } = require('node:util');

const outcomes = new Map([
  ['expected', 'passed'], ['unexpected', 'failed'], ['flaky', 'flaky'], ['skipped', 'skipped'],
]);
const statuses = new Set(['passed', 'failed', 'skipped', 'timedOut', 'interrupted']);
const duration = value => Number.isFinite(value) && value >= 0 ? value : null;
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

function requireField(condition, name) {
  if (!condition) throw new Error('Invalid Playwright JSON report: ' + name);
}

// Keep identifiers useful without copying arbitrary reporter text or absolute paths.
function safeLabel(value) {
  return typeof value === 'string' && /^[\p{L}\p{N} _().-]{1,100}$/u.test(value) &&
    !/token|password|secret|cookie|authorization|[a-z0-9_-]{36,}/i.test(value);
}

// A file name locates the failing test, so words such as "password" must not hide it.
const safeSegment = value => /^[^:\p{C}\p{Zl}\p{Zp}]{1,255}$/u.test(value) && value !== '.' && value !== '..';

function safeFile(value) {
  if (typeof value !== 'string' || /:\/\/|[?#\x00-\x1f\x7f]/.test(value)) return 'unknown';
  const parts = value.replaceAll('\\', '/').split('/');
  const base = parts.at(-1);
  if (!safeSegment(base) || !/\.[cm]?[jt]sx?$/i.test(base)) return 'unknown';
  return parts.every(safeSegment) ? parts.join('/') : base;
}

function* entries(suites, parentFile) {
  requireField(Array.isArray(suites), 'suites must be an array');
  for (const suite of suites) {
    requireField(suite && (suite.specs !== undefined || suite.suites !== undefined), 'missing suite entries');
    const file = suite.file ?? parentFile;
    if (suite.specs !== undefined) {
      requireField(Array.isArray(suite.specs), 'specs must be an array');
      for (const spec of suite.specs) {
        requireField(Array.isArray(spec?.tests) && spec.tests.length, 'missing tests');
        for (const test of spec.tests) yield { test, spec, file: spec.file ?? file, line: positive(spec.line) };
      }
    }
    if (suite.suites !== undefined) yield* entries(suite.suites, file);
  }
}

// Prefer the reporter's outcome. Older/custom reporters may only give attempts.
function outcome(test, expected, attempts) {
  if (test.status !== undefined) {
    requireField(outcomes.has(test.status), 'unknown test outcome');
    return outcomes.get(test.status);
  }
  if (!attempts.length) return 'skipped';
  if (attempts.every(r => r.status === expected)) return 'passed';
  if (attempts.some(r => r.status === expected)) return 'flaky';
  return 'failed';
}

// The names of the documented matchers of Playwright. The source inspection uses the same list.
const matchers = new Set([
  'toBe', 'toBeAttached', 'toBeChecked', 'toBeCloseTo', 'toBeDefined', 'toBeDisabled', 'toBeEditable',
  'toBeEmpty', 'toBeEnabled', 'toBeFalsy', 'toBeFocused', 'toBeGreaterThan', 'toBeGreaterThanOrEqual',
  'toBeHidden', 'toBeInstanceOf', 'toBeInViewport', 'toBeLessThan', 'toBeLessThanOrEqual', 'toBeNaN',
  'toBeNull', 'toBeOK', 'toBeTruthy', 'toBeUndefined', 'toBeVisible', 'toContain', 'toContainClass',
  'toContainEqual', 'toContainText', 'toEqual', 'toHaveAccessibleDescription',
  'toHaveAccessibleErrorMessage', 'toHaveAccessibleName', 'toHaveAttribute', 'toHaveClass',
  'toHaveCount', 'toHaveCSS', 'toHaveId', 'toHaveJSProperty', 'toHaveLength', 'toHaveProperty',
  'toHaveRole', 'toHaveScreenshot', 'toHaveText', 'toHaveTitle', 'toHaveURL', 'toHaveValue',
  'toHaveValues', 'toMatch', 'toMatchAriaSnapshot', 'toMatchObject', 'toMatchSnapshot', 'toPass',
  'toStrictEqual', 'toThrow', 'toThrowError',
]);
const operations = new Set([
  'locator.click', 'locator.fill', 'locator.waitFor', 'locator.press', 'locator.innerText',
  'page.goto', 'page.waitForResponse', 'page.waitForFunction', 'page.waitForURL', 'page.waitForSelector',
  'page.waitForLoadState', 'page.click', 'page.fill', 'browserType.launch',
]);

function symptomOf(message, status) {
  if (status === 'passed') return 'Unexpected pass';
  // An assertion can also fail because its locator matches several elements.
  if (/strict mode violation/i.test(message)) return 'Strict locator violation';
  const matcher = /\bexpect\([^\n]*?\)\.(?:(?:not|resolves|rejects)\.)*(\w+)\(/.exec(message)?.[1];
  if (matchers.has(matcher)) return 'Assertion: ' + matcher;
  if (/net::ERR_|ECONNREFUSED|ENOTFOUND/.test(message)) return 'Network error';
  if (/Target page, context or browser has been closed/.test(message)) return 'Page or browser closed';
  const operation = /\b((?:page|locator|browserType)\.\w+):/.exec(message)?.[1];
  const kind = status === 'timedOut' || /timeout|timed out/i.test(message) ? 'Timeout' : 'Failure';
  return operations.has(operation) ? kind + ': ' + operation : kind;
}

// Messages in the errors list can end with an excerpt of the test source. Drop those lines,
// because the assertions next to the failing line do not describe the failure.
const sourceExcerpt = /^[> ] *\d* \|.*$/gm;

function messageOf(error) {
  const raw = error?.message ?? error;
  return typeof raw === 'string' ? stripVTControlCharacters(raw.slice(0, 8192)).replace(sourceExcerpt, '') : '';
}

// When a test times out, Playwright first records an error that only states the time limit.
// The call that was still waiting is recorded in a later error. An assertion that failed by
// itself has a Timeout line, which an interrupted assertion does not have.
const timeLimit = /^(?:Test timeout|"\w+" hook timeout) of \d+ms exceeded/;
const interruptedCall = /^(?:\w*Error: )?[\w.]+: Test timeout of \d+ms exceeded/;
const interruptedAssertion = /^(?:\w*Error: )?expect\((?:locator|page)\)\.[^\n]* failed(?![^]*\nTimeout:)/m;

function primaryError(result) {
  const first = result?.error ?? result?.errors?.[0];
  if (!timeLimit.test(messageOf(first))) return first;
  return [interruptedCall, interruptedAssertion]
    .map(pattern => result.errors?.find(error => pattern.test(messageOf(error)))).find(Boolean) ?? first;
}

function describeFailure(result) {
  const error = primaryError(result);
  const message = messageOf(error);
  return { error, message, symptom: symptomOf(message, result?.status) };
}

function recordFailure(groups, result, location) {
  const { error, message, symptom } = describeFailure(result);
  // Raw locator and stack strings stay in the in-memory key only.
  const locator = /(?:^|\n)\s*(?:Locator:\s*|-\s*waiting for )((?:getBy\w+|locator)\([^\n]+)/i.exec(message)?.[1];
  const site = result?.errorLocation ?? error?.location;
  const frame = typeof error?.stack === 'string' && error.stack.match(/^\s*at .*?[\\/]([^\\/\n]+:\d+):\d+\)?$/m);
  const origin = site?.file && positive(site.line) ? [site.file, site.line] : frame?.[1];
  const key = locator || origin ? JSON.stringify([symptom, locator || origin]) : Symbol();
  if (!groups.has(key)) groups.set(key, { symptom, count: 0, locations: new Set() });
  const group = groups.get(key);
  group.count++;
  group.locations.add(location);
}

function* evaluate(report) {
  for (const { test, spec, file, line } of entries(report?.suites)) {
    requireField(Array.isArray(test?.results), 'results must be an array');
    const expected = test.expectedStatus ?? 'passed';
    requireField(statuses.has(expected), 'unknown expected status');
    const attempts = test.results.filter(r => {
      requireField(statuses.has(r?.status), 'unknown attempt status');
      return r.status !== 'skipped' && r.status !== 'interrupted';
    });
    const status = outcome(test, expected, attempts);
    const name = test.projectName || test.projectId;
    const measured = status !== 'skipped' && attempts.length && attempts.every(r => duration(r.duration) !== null);
    yield {
      test, spec, source: file, file: safeFile(file), line, name, project: safeLabel(name) ? name : 'unknown', status,
      durationMs: measured ? attempts.reduce((total, r) => total + r.duration, 0) : null,
      last: attempts.findLast(r => r.status !== expected),
    };
  }
}

function inspectResults(report) {
  requireField(report?.errors === undefined || Array.isArray(report.errors), 'errors must be an array');
  const groups = new Map();
  const summary = {
    tests: 0, attempts: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, retries: 0,
    wallMs: duration(report?.stats?.duration), runnerErrors: report?.errors?.length ?? 0,
    slowest: [], flakyTests: [], groups: [],
  };
  for (const { test, file, line, project, status, durationMs, last } of evaluate(report)) {
    summary.tests++;
    summary[status]++;
    const retries = Math.max(0, test.results.length - 1);
    summary.attempts += test.results.length;
    summary.retries += retries;
    if (status === 'failed') recordFailure(groups, last, line ? file + ':' + line : file);
    if (status === 'flaky') summary.flakyTests.push({ file, line, project, retries, symptom: describeFailure(last).symptom });
    if (durationMs !== null) summary.slowest.push({ file, line, project, durationMs });
  }
  requireField(summary.tests || summary.runnerErrors, 'no tests or runner errors');
  summary.slowest = summary.slowest.sort((a, b) => b.durationMs - a.durationMs).slice(0, 5);
  summary.flakyTests.sort((a, b) => b.retries - a.retries);
  summary.groups = Array.from(groups.values(), g => ({ ...g, locations: [...g.locations] }))
    .sort((a, b) => b.count - a.count);
  return summary;
}

function* allSteps(steps) {
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step) continue;
    yield step;
    yield* allSteps(step.steps);
  }
}

// Returns the fixed waits of all attempts, or null when the report does not record where they ran.
// The standard JSON report has no API calls, which must not look like a test without waits.
function fixedWaits(results) {
  if (!results.length) return null;
  const waits = [];
  for (const result of results) {
    const steps = [...allSteps(result.steps)];
    if (!steps.some(step => step.category)) return null;
    for (const { category, title, location, duration: ms } of steps) {
      if (category !== 'pw:api' || !/^Wait for timeout|waitForTimeout/.test(title)) continue;
      const line = positive(location?.line), column = positive(location?.column);
      if (typeof location?.file !== 'string' || !line || !column) return null;
      waits.push({ file: location.file, line, column, ms: duration(ms) });
    }
  }
  return waits;
}

// Returns the tests that ran. The source path and the key identify a test in memory only, because they
// can contain an absolute path or a project name that must not reach the output.
function recordedTests(report) {
  const tests = [];
  for (const { test, spec, source, file, line, name, project, status, durationMs, last } of evaluate(report)) {
    if (status === 'skipped') continue;
    tests.push({
      key: typeof spec.id === 'string' && spec.id ? JSON.stringify([spec.id, name ?? '']) : null,
      source, file, line, column: positive(spec.column), project, status, durationMs, attempts: test.results.length,
      symptom: status === 'failed' ? describeFailure(last).symptom : null, waits: fixedWaits(test.results),
    });
  }
  const startTime = report.stats?.startTime;
  return { startedAt: typeof startTime === 'string' ? Date.parse(startTime) : NaN, tests };
}

module.exports = { inspectResults, recordedTests, primaryError, matchers };
