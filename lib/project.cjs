// project.cjs: Discovery and scan of a Playwright project.
//
// Description:
// Walks a project directory, selects configuration, test, and report files,
// follows the local imports of the tests, and combines the findings.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      Examine the local files that tests import, and sort the findings.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { inspectSource } = require('./inspect-source.cjs');
const { inspectResults } = require('./inspect-results.cjs');

const excluded = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', 'artifacts',
  'playwright-report', 'test-results', 'blob-report', '__snapshots__', 'target', 'storybook-static']);
const configuration = /^playwright(?:\.[\w-]+)*\.config\.[cm]?[jt]s$/i;
const testFile = /(?:^|[.-])(?:spec|test|e2e)\.[cm]?[jt]sx?$/i;
// The order of the extensions decides which file a path without an extension selects.
const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const typescript = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'] };
const declarationFiles = ['.d.ts', '.d.mts', '.d.cts'];
const code = file => extensions.includes(path.extname(file)) && !declarationFiles.some(ext => file.endsWith(ext));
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

function isFile(file) {
  try { return fs.statSync(file).isFile(); }
  catch { return false; }
}

// Returns the source file of a relative import, null when the import leads only to a file
// without code, such as a declaration or JSON file, and undefined when nothing matches.
function resolveImport(dir, source) {
  const base = path.resolve(dir, source);
  const ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
  const index = path.join(base, 'index');
  const names = [], others = [];
  // A path that ends in a slash or a dot segment can only name a directory.
  if (!/(?:^|\/)\.{0,2}$/.test(source)) {
    names.push(base);
    if (Object.hasOwn(typescript, ext)) {
      names.push(...typescript[ext].map(e => stem + e));
      others.push(...declarationFiles.map(e => stem + e));
    }
    names.push(...extensions.map(e => base + e));
    others.push(...[...declarationFiles, '.json'].map(e => base + e));
  }
  names.push(...extensions.map(e => index + e));
  others.push(...[...declarationFiles, '.json'].map(e => index + e));
  return names.find(file => code(file) && isFile(file)) ?? ([...names, ...others].some(isFile) ? null : undefined);
}

function loadResults(file) {
  let report;
  try { report = JSON.parse(read(file, 64)); }
  catch { throw Error('Cannot read Playwright JSON. Check the path, JSON format and 64 MiB limit.'); }
  return inspectResults(report);
}

function scan(root, { input, auto = true, layers = false } = {}) {
  const configs = [], candidates = [], manifests = [], warnings = [], findings = [];
  const assertions = [];
  const reportPaths = new Set(), packages = [];
  const rel = file => clean(relative(root, file));
  const warn = (file, reason) => warnings.push({ file: rel(file) || '.', reason });
  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { warn(dir, 'Could not list directory.'); return; }
    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith('.') || entry.isSymbolicLink()) continue;
      const file = path.join(dir, name);
      if (entry.isDirectory()) {
        if (!skipped(name)) walk(file);
      } else if (entry.isFile()) {
        if (configuration.test(name)) configs.push(file);
        else if (testFile.test(name)) candidates.push(file);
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
  const scopes = configs.sort().map(file => {
    const base = path.dirname(file);
    let dirs = [];
    try {
      const config = inspectSource(read(file, 2), rel(file), { config: true });
      dirs = config.testDirs.map(d => inside(base, d)).filter(Boolean);
      if (dirs.length !== config.testDirs.length) warn(file, 'Ignored a non-local testDir.');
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
  for (const file of manifests) {
    try {
      const pkg = JSON.parse(read(file, 2));
      if ([pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some(deps =>
        deps?.['@playwright/test'] || deps?.playwright)) packages.push(path.dirname(file));
    } catch { /* A manifest is only a fallback signal. */ }
  }

  let declarations = 0, files = 0, importedFiles = 0;
  const examined = new Set(), sources = [];
  function record(file, result) {
    examined.add(file);
    for (const item of result.findings) findings.push({ file: rel(file), ...item });
    // The imports of a configuration file are not part of a test.
    if (!configs.includes(file)) sources.push({ file, imports: result.imports });
  }
  for (const file of candidates.sort()) {
    const parents = scopes.filter(s => within(s.base, file));
    const configured = scopes.some(s => s.dirs.some(dir => within(dir, file)));
    if (parents.length && !configured) continue;
    const probable = configured || packages.some(dir => within(dir, file));
    let result;
    try { result = inspectSource(read(file, 2), rel(file), { layers }); }
    catch {
      if (probable) {
        warn(file, 'Skipped unreadable, oversized (>2 MiB) or unparseable test source.');
        examined.add(file);
      }
      continue;
    }
    if (result.otherRunner || (!result.playwright && (!probable || !result.declarations))) continue;
    if (!result.declarations && !result.findings.length) continue;
    files++;
    declarations += result.declarations;
    record(file, result);
    if (layers) for (const item of result.assertions) assertions.push(item);
  }

  // Returns the file to examine, null when there is none, or undefined when the import cannot be followed.
  function follow(from, source) {
    if (/^(?:@\/|~\/|#)/.test(source)) return;
    if (!/^\.\.?(?:\/|$)/.test(source)) return null;
    const file = resolveImport(path.dirname(from), source);
    if (!file) return file;
    if (!within(root, file) || relative(root, path.dirname(file)).split('/').some(skipped)) return;
    if (fs.realpathSync(file) === file) return file;
  }
  // The loop also visits the files that it adds, so that imports of imported files are followed.
  for (const { file, imports } of sources) {
    const targets = imports.map(source => follow(file, source));
    if (targets.includes(undefined)) warn(file, 'Could not follow a local import. Findings in imported files may be missing.');
    for (const target of targets) {
      if (!target || examined.has(target)) continue;
      examined.add(target);
      let result;
      try { result = inspectSource(read(target, 2), rel(target)); }
      catch {
        warn(target, 'Skipped unreadable, oversized (>2 MiB) or unparseable imported file.');
        continue;
      }
      importedFiles++;
      record(target, result);
    }
  }
  findings.sort((a, b) => order(a.file, b.file) || a.line - b.line || a.column - b.column);

  let runtime = null, report = null;
  if (input) {
    runtime = loadResults(input);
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
        found.push({ file, data: inspectResults(json) });
      } catch (err) {
        if (err.code !== 'ENOENT' && !['results.json','report.json'].includes(relative(root,file)))
          warn(file, 'Skipped unreadable or invalid Playwright report.');
      }
    }
    if (found.length === 1) {
      report = rel(found[0].file);
      runtime = found[0].data;
    } else if (found.length > 1) {
      warn(root, 'Multiple JSON reports found. Select one with --input.');
    }
  }
  if (!runtime && !files) {
    if (configs.length) throw Error('Playwright config found but no readable test declarations. Check testDir and test filenames or use --input.');
    throw Error('No Playwright tests or report found. Run in a Playwright repository or pass --input results.json.');
  }
  return { configs: configs.map(rel), files, importedFiles, declarations, findings, warnings, report, runtime,
    ...(layers ? { assertions } : {}) };
}

module.exports = { scan, read, label, order };
