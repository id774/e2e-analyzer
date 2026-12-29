// history.cjs: Comparison of a recorded run with earlier runs.
//
// Description:
// Reads the earlier Playwright JSON reports in a directory and finds new and
// continuing failures, unstable tests, and slower tests of the current run.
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
const fs = require('node:fs');
const path = require('node:path');
const { read, label, order } = require('./project.cjs');
const { inspectResults, recordedTests } = require('./inspect-results.cjs');

const limit = 100;
const minimum = 5;

function readRuns(dir, currentFile) {
  let names;
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.json')).map(entry => entry.name);
  } catch { throw Error('Cannot read the --history directory.'); }
  if (names.length > limit) throw Error('The --history directory contains more than ' + limit + ' JSON files.');
  const runs = [];
  try {
    const current = fs.statSync(currentFile);
    for (const name of names) {
      const file = path.join(dir, name), { dev, ino } = fs.lstatSync(file);
      if (dev === current.dev && ino === current.ino) continue;
      const json = JSON.parse(read(file, 64));
      if (!Array.isArray(json?.suites)) continue;
      // A report without a test or a runner error is invalid, as it is for --input.
      inspectResults(json);
      runs.push(recordedTests(json));
    }
  } catch { throw Error('Cannot read a report in the --history directory. Check the JSON format and 64 MiB limit.'); }
  return runs;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const steady = test => test.status === 'passed' && test.attempts === 1 && test.durationMs !== null;
const count = (tests, status) => tests.filter(test => test.status === status).length;
const byPlace = (a, b) => order(a.file, b.file) || a.line - b.line;

function compareHistory(dir, current, root) {
  const runs = readRuns(dir, current.file).sort((a, b) => a.startedAt - b.startedAt);
  const times = [...runs, current].map(run => run.startedAt);
  // The comparison is also false for a missing time, which is NaN.
  if (Number.isNaN(current.startedAt) || !times.every((time, i) => !i || time > times[i - 1]))
    throw Error('The reports for --history must have different start times, and the current report must be the latest.');

  // The same key twice in one report does not identify a test, so such tests are not compared.
  const earlier = new Map(), ambiguous = new Set([null]);
  for (const { tests } of [...runs, current]) {
    const seen = new Set();
    for (const { key } of tests) seen.has(key) ? ambiguous.add(key) : seen.add(key);
  }
  for (const { tests } of runs) for (const test of tests) {
    if (!earlier.has(test.key)) earlier.set(test.key, []);
    earlier.get(test.key).push(test);
  }

  const failures = [], unstable = [], slower = [];
  let tests = 0, comparable = 0;
  for (const test of current.tests) {
    const { file, line, project, status, symptom, durationMs } = test, identified = !ambiguous.has(test.key);
    const past = identified && earlier.get(test.key) || [];
    if (past.length) tests++;
    if (status === 'failed') {
      const recovered = past.findLastIndex(item => item.status !== 'failed');
      const run = past.length - recovered;
      failures.push({ file, line, project, symptom, state: !past.length ? 'undetermined' : run > 1 ? 'continuing' : 'new', runs: past.length ? run : 1 });
    }
    if (!identified) continue;
    const all = [...past, test], observed = all.length, failed = count(all, 'failed'), flaky = count(all, 'flaky');
    if (failed + flaky && failed < observed) unstable.push({ file, line, project, observed, failed, flaky,
      failureRate: observed < minimum ? null : failed / observed, flakyRate: observed < minimum ? null : flaky / observed });
    const usual = past.filter(steady);
    if (!steady(test) || usual.length < minimum) continue;
    comparable++;
    const medianMs = median(usual.map(item => item.durationMs));
    if (durationMs >= medianMs * 1.5 && durationMs - medianMs >= 1000) slower.push({ file, line, project, durationMs, medianMs });
  }
  const states = ['new', 'continuing', 'undetermined'];
  failures.sort((a, b) => states.indexOf(a.state) - states.indexOf(b.state) || byPlace(a, b));
  unstable.sort((a, b) => b.failed + b.flaky - a.failed - a.flaky || byPlace(a, b));
  slower.sort((a, b) => b.durationMs - b.medianMs - a.durationMs + a.medianMs || byPlace(a, b));
  return { directory: label(root, fs.realpathSync(dir)) || '.', runs: runs.length, tests, notCompared: current.tests.length - tests,
    failures, unstable, slower: comparable ? slower : null };
}

module.exports = { compareHistory };
