// relate.cjs: Connection of static findings with recorded tests.
//
// Description:
// Finds the source of each recorded test and fixed wait by its file and line,
// and shows how the tests that contain a finding ended.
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
const path = require('node:path');

// These findings describe which tests run, not what happens in a test.
const unrelated = new Set(['focused-test', 'skipped-test', 'serial-suite']);
const inside = ({ line, column }, [start, end]) =>
  (line > start.line || (line === start.line && column > start.column)) &&
  (line < end.line || (line === end.line && column <= end.column));

// The sources contain the positions of tests and fixed waits in each file. The findings are expected in
// the order of file, line, and column, which stays the order of equal results.
function relate(findings, sources, tests) {
  const names = Map.groupBy(sources, source => path.posix.basename(source.file));
  const grouped = Map.groupBy(findings, finding => finding.file);
  // A report can be relative to a directory below the scanned one, so a shorter name also matches.
  function candidates(file) {
    if (typeof file !== 'string') return [];
    const name = file.replaceAll('\\', '/');
    return (names.get(path.posix.basename(name)) ?? []).filter(source => source.file === name || source.file.endsWith('/' + name));
  }
  function declarationOf({ source: file, line, column }) {
    const found = candidates(file).map(source => ({ source, declarations: source.tests.filter(item => item.line === line) }))
      .filter(item => item.declarations.length);
    if (found.length !== 1) return;
    const [{ source, declarations }] = found;
    const exact = declarations.length === 1 ? declarations
      : declarations.filter(({ columns: [first, last] }) => column >= first && column <= last);
    return exact.length === 1 ? { source, declaration: exact[0] } : undefined;
  }

  const links = new Map(), uncertain = new Set();
  function link(finding, test) {
    if (!links.has(finding)) links.set(finding, { tests: new Set(), waits: [] });
    links.get(finding).tests.add(test);
    return links.get(finding);
  }
  let matched = 0, unmatched = 0;
  for (const test of tests) {
    const found = declarationOf(test);
    if (found) {
      matched++;
      for (const finding of grouped.get(found.source.file) ?? [])
        if (!unrelated.has(finding.rule) && found.declaration.ranges.some(range => inside(finding, range))) link(finding, test);
    } else unmatched++;
    for (const wait of test.waits ?? []) {
      const calls = candidates(wait.file).flatMap(source => source.waits
        .filter(({ name: [line, column] }) => line === wait.line && column === wait.column)
        .map(({ line, column }) => grouped.get(source.file)
          .find(item => item.rule === 'fixed-wait' && item.line === line && item.column === column)));
      if (calls.length === 1) link(calls[0], test).waits.push(wait.ms);
      else calls.forEach(finding => uncertain.add(finding));
    }
  }

  const items = findings.filter(finding => links.has(finding)).map(finding => {
    const { file, line, column, rule } = finding, { waits } = links.get(finding), related = [...links.get(finding).tests];
    const recorded = rule === 'fixed-wait' && !uncertain.has(finding) && related.every(test => test.waits);
    const count = status => related.filter(test => test.status === status).length;
    return {
      file, line, column, rule, tests: related.length, failed: count('failed'), flaky: count('flaky'),
      calls: recorded ? waits.length : null,
      waitMs: recorded && !waits.includes(null) ? waits.reduce((total, ms) => total + ms, 0) : null,
    };
  });
  items.sort((a, b) => b.failed + b.flaky - a.failed - a.flaky || (b.waitMs ?? -1) - (a.waitMs ?? -1));
  return { matched, unmatched, items };
}

module.exports = { relate };
