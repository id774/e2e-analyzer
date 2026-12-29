// diff.cjs: Selection of the findings on changed lines.
//
// Description:
// Reads the lines that a unified diff adds and selects the findings that are
// located on them. Git is not run.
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
const { read, label, clean, within } = require('./project.cjs');

const escapes = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

// Returns the path of a file header without its prefix, or null for a missing file. Git quotes a path
// with special characters and writes a tab after a path with spaces.
function headerPath(text, prefix) {
  let name = text.split('\t', 1)[0].replace(/\r$/, '');
  if (name === '/dev/null') return null;
  if (name.startsWith('"')) {
    const quoted = /^"((?:[^"\\]|\\(?:[abtnvfr"\\]|[0-3][0-7]{2}))*)"$/.exec(name);
    if (!quoted) throw Error();
    // The octal numbers are bytes, and several of them can form one character.
    name = Buffer.concat(quoted[1].match(/\\[0-7]{3}|\\.|[^\\]+/g).map(part => part[0] !== '\\' ? Buffer.from(part)
      : Buffer.from([escapes[part[1]] ?? parseInt(part.slice(1), 8)]))).toString();
  }
  if (!name.startsWith(prefix)) throw Error();
  return name.slice(prefix.length);
}

// Returns a map from each path to the numbers of the lines that the diff adds to it.
function addedLines(text) {
  const added = new Map(), lines = text.split('\n');
  let recognized = text === '';
  for (let i = 0; i < lines.length;) {
    if (/^diff --(?:cc|combined) /.test(lines[i])) throw Error();
    if (/^diff --git /.test(lines[i])) recognized = true;
    if (!lines[i].startsWith('--- ') || !lines[i + 1]?.startsWith('+++ ')) {
      if (/^@@/.test(lines[i])) throw Error();
      i++;
      continue;
    }
    headerPath(lines[i].slice(4), 'a/');
    const file = headerPath(lines[i + 1].slice(4), 'b/');
    i += 2;
    if (!/^@@ /.test(lines[i])) throw Error();
    while (/^@@ /.test(lines[i])) {
      const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i++]);
      if (!hunk) throw Error();
      let before = Number(hunk[1] ?? 1), number = Number(hunk[2]), after = Number(hunk[3] ?? 1);
      // Only the numbers of the hunk show where it ends, because an added line can look like a header.
      while (before > 0 || after > 0) {
        const mark = lines[i++]?.[0];
        if (mark === '\\') continue;
        if (mark === '-') before--;
        else if (mark === '+' && file !== null) {
          if (!added.has(file)) added.set(file, new Set());
          added.get(file).add(number++);
          after--;
        } else if (mark === ' ') { before--; after--; number++; }
        else throw Error();
      }
      if (before || after) throw Error();
      if (lines[i]?.startsWith('\\')) i++;
    }
    // A line that belongs to no hunk shows that the numbers are wrong.
    if (/^[+ ]|^-(?!- |-- )/.test(lines[i])) throw Error();
    recognized = true;
  }
  if (!recognized) throw Error();
  return added;
}

function readDiff(file, root) {
  let added;
  try { added = addedLines(read(file, 64)); }
  catch { throw Error('Cannot read the diff. Create it with git diff --relative and the prefixes a/ and b/.'); }
  for (const name of added.keys()) {
    const target = path.resolve(root, name);
    let found = false;
    try { found = !path.isAbsolute(name) && within(root, target) && Boolean(fs.lstatSync(target)); }
    catch { /* The error below covers every reason. */ }
    if (!found) throw Error('The diff does not match the scanned directory. Create it there with git diff --relative.');
  }
  return { file: label(root, fs.realpathSync(file)), added: new Map([...added].map(([name, lines]) => [clean(name), lines])) };
}

function selectFindings({ file, added }, all) {
  const findings = all.filter(item => added.get(item.file)?.has(item.line));
  const totals = { error: 0, warning: 0, info: 0 };
  for (const { severity } of findings) totals[severity]++;
  return { file, files: added.size, findings, totals };
}

module.exports = { readDiff, selectFindings };
