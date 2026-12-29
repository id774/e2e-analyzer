// results.cjs: Verdicts and statistics for benchmark runs.
//
// Description:
// Judges every run against the expected conditions and computes elapsed time
// statistics and savings.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      Accept a byte order mark at the beginning of a report.
// v1.0 2026-12-28
//      Initial release.

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { methods, faults, schedule } = require('./measure.cjs');
const { analyze } = require('./analyze.cjs');
const ids = require('../cases.cjs').map(c => c.id);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function stats(values) {
  const sorted = values.filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  const n = sorted.length;
  return { n, min: sorted[0] ?? null, max: sorted.at(-1) ?? null,
    median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null };
}

function difference(from, to) {
  if (![from, to].every(Number.isFinite)) return null;
  return { ms: from - to, percent: from ? 100 * (from - to) / from : null };
}

function verdict(entry, report, diagnosis, workers) {
  const { method, bug, exitCode } = entry;
  const error = { outcome: 'execution-error' };
  if (!report || entry.interrupted || entry.signal || report.errors?.length ||
      report.suites?.length !== 1 || !entry.browser || !Number.isFinite(entry.elapsedMs)) return error;
  const specs = report.suites[0].specs;
  if (!specs?.length || specs.some(s => s.tests.length !== 1 || s.tests[0].projectName !== method ||
      s.tests[0].expectedStatus !== 'passed' || s.tests[0].results.length !== 1 ||
      s.tests[0].results[0].retry !== 0)) return error;
  const passed = exitCode === 0 && report.stats.status === 'passed' &&
    specs.every(s => s.tests[0].results[0].status === 'passed' && !s.tests[0].results[0].errors.length);
  if (bug === 'none') {
    if (!passed || !isDeepStrictEqual(specs.map(s => s.title).sort(), ids)) return error;
    const count = title => diagnosis.steps.find(s => s.title === title)?.count ?? 0;
    const fork = method === 'fork';
    const expected = fork ? 1 + count('prepare') : 12;
    if ((fork && (count('prepare') < 1 || count('prepare') > workers)) ||
        count('restore') !== (fork ? 11 : 0) || count('purchase') !== 12 ||
        !['login', 'cart', 'address'].every(name => count(name) === expected) ||
        diagnosis.waits.count !== (method === 'slow' ? 36 : 0) ||
        diagnosis.waits.configuredMs !== (method === 'slow' ? 14400 : 0)) return error;
    return { outcome: 'passed' };
  }
  const [id, check, expected, actual] = faults[bug];
  if (specs.length !== 1 || specs[0].title !== id) return error;
  if (passed) return { outcome: 'missed' };
  const result = specs[0].tests[0].results[0];
  if (exitCode !== 1 || report.stats.status !== 'failed' || result.status !== 'failed' ||
      result.errors.length !== 1) return error;
  const match = /^(?:Error: )?MISMATCH (\{.*\})$/.exec(result.errors[0].message);
  if (!match) return error;
  const phase = method === 'fork' && bug === 'cart' ? 'setup' : 'case';
  let evidence;
  try { evidence = JSON.parse(match[1]); } catch { return error; }
  if (!isDeepStrictEqual(evidence, { id, check, expected, actual, phase })) return error;
  return { outcome: phase === 'setup' ? 'detected-in-setup' : 'detected', evidence };
}

function summarize(dir) {
  const run = read(path.join(dir, 'run.json'));
  const { options, entries } = run;
  const plan = schedule(options);
  const validation = options.mode === 'faults';
  for (const entry of entries) {
    try {
      if (!/^raw\/\d+-(slow|lean|fork)-[a-z]+\.json$/.test(entry.report)) throw Error();
      const report = read(path.join(dir, entry.report));
      entry.diagnosis = analyze(report);
      entry.cases = report.suites[0].specs.map(s => ({ id: s.title, status: s.tests[0].results[0].status }));
      Object.assign(entry, verdict(entry, report, entry.diagnosis, options.workers));
    } catch {
      entry.outcome = 'execution-error';
      entry.error = 'The report is missing or malformed.';
    }
  }
  const browsers = new Set(entries.map(e => e.browser));
  run.environment.browser = browsers.size === 1 ? entries[0].browser : null;
  run.ok = !run.codeChanged && Boolean(run.environment.browser) && entries.length === plan.length &&
    plan.every((row, i) => Object.entries(row).every(([k, v]) => entries[i][k] === v) &&
      (row.stage === 'fault' ? entries[i].evidence : entries[i].outcome === 'passed'));
  if (validation) {
    run.detected = Object.fromEntries(methods.map(m => [m, entries.filter(e => e.method === m && e.evidence).length]));
  } else {
    run.times = Object.fromEntries(methods.map(m => [m, stats(entries.filter(e =>
      e.method === m && e.stage === 'sample' && e.outcome === 'passed').map(e => e.elapsedMs))]));
    const { slow, lean, fork } = run.times;
    run.primary = run.ok ? difference(lean.median, fork.median) : null;
    run.waitRemoval = run.ok ? difference(slow.median, lean.median) : null;
  }
  return run;
}
module.exports = { stats, difference, verdict, summarize, read };
