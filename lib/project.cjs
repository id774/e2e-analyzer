// project.cjs: Discovery and scan of a Playwright project.
//
// Description:
// Walks a project directory, selects configuration, test, and report files,
// follows the local imports of the tests, and combines the findings with the
// reviewed settings and the recorded tests.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Examine every directory of a testDir that a configuration names, except
//      for node_modules, as Playwright does.
// v1.1 2026-12-29
//      Examine the local files that tests import, sort the findings, and warn
//      about directories and files whose tests are not recognized. Collect the
//      reviewed settings and connect the findings with the recorded tests. Read
//      the configuration of component tests.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { inspectSource } = require('./inspect-source.cjs');
const { inspectResults, recordedTests } = require('./inspect-results.cjs');
const { relate } = require('./relate.cjs');
const { createResolver } = require('./resolve.cjs');

const excluded = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', 'artifacts',
  'playwright-report', 'test-results', 'blob-report', '__snapshots__', 'target', 'storybook-static']);
const configuration = /^playwright(?:-ct)?(?:\.[\w-]+)*\.config\.[cm]?[jt]s$/i;
const testFile = /(?:^|[.-])(?:spec|test|e2e)\.[cm]?[jt]sx?$/i;
const skipped = name => name.startsWith('.') || excluded.has(name) || name.endsWith('-snapshots');
const clean = s => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '?');
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');
// Compare by code unit, because the result must not depend on the locale.
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};
function read(file, maxMiB) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > maxMiB * 1024 * 1024) throw Error('Not a regular file or over ' + maxMiB + ' MiB.');
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

// A file outside the scanned directory is shown without its directory.
const label = (root, file) => clean(within(root, file) ? relative(root, file) : path.basename(file));

const summarize = (file, json) => ({ file, runtime: inspectResults(json), ...recordedTests(json) });
function loadResults(file) {
  let report;
  try { report = JSON.parse(read(file, 64)); }
  catch { throw Error('Cannot read Playwright JSON. Check the path, JSON format and 64 MiB limit.'); }
  return summarize(file, report);
}

function scan(root, { input, auto = true, layers = false, history = false } = {}) {
  const configs = [], candidates = new Set(), manifests = [], warnings = [], findings = [], settings = [];
  const assertions = [];
  const reportPaths = new Set(), packages = [], projects = [];
  const walked = new Set(), namedDirs = [];
  const rel = file => clean(relative(root, file));
  const warn = (file, reason) => warnings.push({ file: rel(file) || '.', reason });
  // In a directory that a configuration names, Playwright leaves out only node_modules. The scan does the
  // same there and collects only test files, because the first walk has collected the other files.
  function walk(dir, named = false) {
    const first = !walked.has(dir);
    walked.add(dir);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch {
      if (first) warn(dir, 'Could not list directory.');
      return;
    }
    for (const entry of entries) {
      const name = entry.name;
      if ((!named && name.startsWith('.')) || entry.isSymbolicLink()) continue;
      const file = path.join(dir, name);
      if (entry.isDirectory()) {
        if (named ? name !== 'node_modules' : !skipped(name)) walk(file, named);
      } else if (entry.isFile()) {
        if (testFile.test(name)) candidates.add(file);
        else if (named) continue;
        else if (configuration.test(name)) configs.push(file);
        else if (name === 'package.json') manifests.push(file);
      }
    }
  }
  walk(root);

  // Config strings and reporter filenames are untrusted data, never modules.
  function inside(base, value) {
    if (!value || path.isAbsolute(value) || value.includes('\0')) return;
    const file = path.resolve(base, value);
    if (within(root, file)) return file;
  }
  // Returns whether the scan examines the files of a directory.
  function covered(dir) {
    const names = relative(root, dir).split('/');
    return !names.some(skipped) || (!names.includes('node_modules') && namedDirs.some(named => within(named, dir)));
  }
  // The walk does not reach every directory that a configuration can name.
  function reachable(dir) {
    try { return fs.statSync(dir).isDirectory() && covered(dir) && fs.realpathSync(dir) === dir; }
    catch { return false; }
  }
  const scopes = configs.sort().map(file => {
    const base = path.dirname(file);
    let dirs = [];
    try {
      const config = inspectSource(read(file, 2), rel(file), { config: true });
      for (const item of config.settings) settings.push({ file: rel(file), ...item });
      dirs = config.testDirs.map(d => inside(base, d)).filter(Boolean);
      namedDirs.push(...dirs.filter(dir => config.namedDirs.some(name => inside(base, name) === dir)));
      if (dirs.length !== config.testDirs.length) warn(file, 'Ignored a non-local testDir.');
      if (!dirs.every(reachable)) warn(file, 'Could not scan a testDir. It is missing, excluded, or behind a symbolic link.');
      if (config.dynamic) warn(file, 'Custom patterns or dynamic settings. File selection is approximate.');
      for (const name of config.reportFiles) {
        const candidate = inside(base, name);
        if (candidate) reportPaths.add(candidate);
      }
      if (!config.testDirs.length) dirs.push(base);
    } catch {
      warn(file, 'Could not parse config. Falling back to test filename conventions.');
      dirs = [base];
    }
    return { base, dirs };
  });
  for (const dir of namedDirs) if (reachable(dir)) walk(dir, true);
  for (const file of manifests.sort()) {
    try {
      const pkg = JSON.parse(read(file, 2));
      if ([pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some(deps =>
        deps?.['@playwright/test'] || deps?.playwright)) packages.push(path.dirname(file));
      projects.push({ file, pkg });
    } catch { /* A manifest is only a fallback signal. */ }
  }

  let declarations = 0, files = 0, importedFiles = 0, unrecognized = 0;
  const examined = new Set(), uncounted = new Set(), sources = [], positions = [], paths = new Map();
  function record(file, result) {
    examined.add(file);
    positions.push({ file: rel(file), tests: result.tests, waits: result.waits });
    for (const item of result.findings) findings.push({ file: rel(file), ...item });
    paths.set(rel(file), relative(root, file));
    // The imports of a configuration file are not part of a test.
    if (!configs.includes(file)) sources.push({ file, imports: result.imports });
  }
  for (const file of [...candidates].sort()) {
    const parents = scopes.filter(s => within(s.base, file));
    const configured = scopes.some(s => s.dirs.some(dir => within(dir, file)));
    if (parents.length && !configured) continue;
    const probable = configured || packages.some(dir => within(dir, file));
    let result;
    try { result = inspectSource(read(file, 2), rel(file), { layers, selected: configured }); }
    catch {
      if (probable) {
        warn(file, 'Skipped unreadable, oversized (>2 MiB) or unparseable test source.');
        examined.add(file);
      }
      continue;
    }
    if (result.otherRunner) continue;
    // Without a configuration, nothing states which files belong to Playwright.
    const uncertain = (configured || !configs.length) && !result.declarations && !result.globalRunner &&
      result.imports.length > 0;
    if (!result.playwright && !(probable && (result.declarations || uncertain))) continue;
    if (uncertain) {
      unrecognized++;
      warn(file, 'Could not recognize a test in this file. Tests that it defines in another way are not counted.');
    }
    if (!result.declarations && !result.findings.length) {
      uncounted.add(file);
      sources.push({ file, imports: result.imports });
      continue;
    }
    files++;
    declarations += result.declarations;
    record(file, result);
    if (layers) for (const item of result.assertions) assertions.push(item);
  }

  const allowed = file => within(root, file) && covered(path.dirname(file)) &&
    fs.realpathSync(file) === file;
  const follow = createResolver({ root, manifests: projects, allowed, read: file => read(file, 2), warn });
  // The loop also visits the files that it adds, so that imports of imported files are followed.
  for (const { file, imports } of sources) {
    const targets = imports.map(source => follow(file, source));
    if (targets.includes(undefined)) warn(file, 'Could not follow a local import. Findings in imported files may be missing.');
    for (const target of targets) {
      if (!target || examined.has(target)) continue;
      examined.add(target);
      // Its imports are already followed, and it has no findings.
      if (uncounted.has(target)) { importedFiles++; continue; }
      let result;
      try { result = inspectSource(read(target, 2), rel(target), { imported: true }); }
      catch {
        warn(target, 'Skipped unreadable, oversized (>2 MiB) or unparseable imported file.');
        continue;
      }
      importedFiles++;
      record(target, result);
    }
  }
  findings.sort((a, b) => order(a.file, b.file) || a.line - b.line || a.column - b.column);
  settings.sort((a, b) => order(a.file, b.file));

  let current = null, report = null;
  if (input) {
    current = loadResults(input);
    report = label(root, input);
  } else if (auto) {
    for (const name of ['playwright-report/results.json','test-results/results.json','playwright-report.json',
      'playwright-results.json','test-results.json','results.json','report.json']) reportPaths.add(path.join(root, name));
    const found = [];
    for (const file of reportPaths) {
      try {
        // Do not traverse symlinked directories, including directories in reporter config.
        if (!file.endsWith('.json') || fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) continue;
        const json = JSON.parse(read(file, 64));
        if (!Array.isArray(json?.suites)) continue;
        found.push(summarize(file, json));
      } catch (err) {
        if (err.code !== 'ENOENT' && !['results.json','report.json'].includes(relative(root,file)))
          warn(file, 'Skipped unreadable or invalid Playwright report.');
      }
    }
    if (found.length === 1) {
      report = rel(found[0].file);
      [current] = found;
    } else if (found.length > 1) {
      warn(root, 'Multiple JSON reports found. Select one with --input.');
    }
  }
  if (history && !current) throw Error('--history needs one report of the current run. Use --input.');
  if (!current && !files && !unrecognized) {
    if (configs.length) throw Error('Playwright config found but no readable test declarations. Check testDir and test filenames or use --input.');
    throw Error('No Playwright tests or report found. Run in a Playwright repository or pass --input results.json.');
  }
  return { configs: configs.map(rel), files, importedFiles, declarations, findings, settings, warnings, report,
    runtime: current?.runtime ?? null, related: current && files ? relate(findings, positions, current.tests) : null,
    paths, ...(layers ? { assertions } : {}), ...(history ? { current } : {}) };
}

module.exports = { scan, read, label, order, clean, within };
