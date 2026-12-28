// baseline.cjs: Baseline of known findings.
//
// Description:
// Reads, validates, and writes a baseline file, and compares it with the
// current static findings and scope warnings.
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
const { writeFiles } = require('./scan-report.cjs');

// A finding is identified by its rule and a scope warning by its reason. Line numbers are left
// out, because moving code must not create a new finding.
const kinds = [['findings', 'rule'], ['warnings', 'reason']];
const id = (item, key) => JSON.stringify([item.file, item[key]]);

function group(items, key) {
  const groups = new Map();
  for (const item of items) {
    const { file, [key]: value, severity = 'warning' } = item;
    const entry = groups.get(id(item, key)) ?? { file, [key]: value, severity, count: 0 };
    entry.count++;
    groups.set(id(item, key), entry);
  }
  return [...groups.values()].sort((a, b) => order(a.file, b.file) || order(a[key], b[key]));
}

function valid(baseline) {
  return baseline?.schemaVersion === 1 && kinds.every(([kind, key]) => {
    const entries = baseline[kind];
    return Array.isArray(entries) && entries.every(entry => typeof entry?.file === 'string' &&
      typeof entry[key] === 'string' && Number.isInteger(entry.count) && entry.count > 0) &&
      new Set(entries.map(entry => id(entry, key))).size === entries.length;
  });
}

function readBaseline(file) {
  try {
    const baseline = JSON.parse(read(file, 2));
    if (valid(baseline)) return baseline;
  } catch { /* The error below covers every reason. */ }
  throw Error('Cannot read the baseline. Check the path and format, or create the file with --update-baseline.');
}

function writeBaseline(file, result) {
  const baseline = { schemaVersion: 1 };
  for (const [kind, key] of kinds)
    baseline[kind] = group(result[kind], key).map(({ severity, ...entry }) => entry);
  try { writeFiles(path.dirname(file), [[path.basename(file), JSON.stringify(baseline, null, 2) + '\n']]); }
  catch (err) {
    // The message of a system error contains an absolute path.
    throw err.code ? Error('Cannot write the baseline. Check the path and its permissions.') : err;
  }
  return baseline;
}

// Failed tests, runner errors, and flaky tests are part of the totals but never of a baseline,
// so subtracting the covered items leaves them in the result.
function compareBaseline(baseline, result, root, file) {
  const totals = { ...result.totals }, increased = [];
  let outdated = 0;
  for (const [kind, key] of kinds) {
    const known = new Map(baseline[kind].map(entry => [id(entry, key), entry.count]));
    for (const { count, ...item } of group(result[kind], key)) {
      const covered = known.get(id(item, key)) ?? 0;
      totals[item.severity] -= Math.min(count, covered);
      if (count > covered) increased.push({ ...item, count, known: covered });
      if (count >= covered) known.delete(id(item, key));
    }
    outdated += known.size;
  }
  return { file: label(root, fs.realpathSync(file)), totals, increased, outdated };
}

module.exports = { readBaseline, writeBaseline, compareBaseline };
