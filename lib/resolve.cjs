// resolve.cjs: Resolution of imports to source files.
//
// Description:
// Finds the source file that an import refers to. Reads the path settings of
// TypeScript and the package manifests as data and never runs them.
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
const { isBuiltin } = require('node:module');
const { parseExpression } = require('@babel/parser');

// The order of the extensions decides which file a path without an extension selects.
const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const typescript = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'] };
const declarationFiles = ['.d.ts', '.d.mts', '.d.cts'];
const code = file => extensions.includes(path.extname(file)) && !declarationFiles.some(ext => file.endsWith(ext));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const local = value => /^\.\.?\//.test(value);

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

// TypeScript settings can contain comments and trailing commas, so JSON.parse cannot read them.
function parseSettings(text) {
  function value(node) {
    if (node?.type === 'ObjectExpression') {
      return Object.fromEntries(node.properties.filter(p => p.type === 'ObjectProperty' && !p.computed)
        .map(p => [p.key.value ?? p.key.name, value(p.value)]));
    }
    if (node?.type === 'ArrayExpression') return node.elements.map(value);
    if (node?.type === 'StringLiteral') return node.value;
  }
  return value(parseExpression(text));
}

// Returns the best key for the source and the text that its * stands for. An exact key comes
// first, and then the key with the longest text before the *.
function match(entries, source) {
  if (Object.hasOwn(entries, source) && !source.includes('*')) return { key: source, star: '' };
  let best = null;
  for (const key of Object.keys(entries)) {
    const [prefix, suffix, ...rest] = key.split('*');
    if (suffix === undefined || rest.length || (best && prefix.length <= best.prefix.length)) continue;
    if (source.length < prefix.length + suffix.length || !source.startsWith(prefix) || !source.endsWith(suffix)) continue;
    best = { key, prefix, star: source.slice(prefix.length, source.length - suffix.length) };
  }
  return best;
}

// Lists the targets of a manifest entry in their written order, without evaluating conditions.
function targetsOf(value) {
  if (typeof value === 'string') return [value];
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(targetsOf) : [];
}

const fill = (target, star) => target.replaceAll('*', () => star);

// The caller supplies the limits on what may be read. The function allowed states whether an
// existing file may be examined, and read returns its content. The manifests hold the parsed
// package.json files of the project in the order of their paths. The function warn receives a
// settings file whose aliases are not completely known.
function createResolver({ root, manifests, allowed, read, warn }) {
  const settings = new Map(), loading = new Set(), warned = new Set(), closest = new Map(), workspace = new Map();
  for (const { file, pkg } of manifests) {
    if (typeof pkg.name === 'string' && !workspace.has(pkg.name)) workspace.set(pkg.name, { dir: path.dirname(file), pkg });
  }
  const manifestOf = new Map(manifests.map(({ file, pkg }) => [file, pkg]));

  // Returns the first source file among the targets. Otherwise, null means that a target exists
  // but has nothing to examine, and undefined means that no target can be used.
  function first(dir, targets) {
    let result;
    for (const target of targets) {
      const file = resolveImport(dir, target);
      if (file && allowed(file)) return file;
      if (file === null) result = null;
    }
    return result;
  }

  // Returns the path settings of a file with everything that it inherits, or undefined when the
  // file cannot be used.
  function load(file) {
    if (settings.has(file)) return settings.get(file);
    // A file that extends itself, directly or through others, adds nothing.
    if (loading.has(file)) return { references: [] };
    loading.add(file);
    const result = parseFile(file);
    loading.delete(file);
    settings.set(file, result);
    return result;
  }

  function parseFile(file) {
    let data;
    try {
      if (isFile(file) && allowed(file)) data = parseSettings(read(file));
    } catch { /* An invalid file is treated like a missing one. */ }
    if (!isObject(data)) return;
    const dir = path.dirname(file);
    const result = { references: [] };
    for (const parent of [data.extends].flat()) {
      if (typeof parent !== 'string' || !local(parent)) continue;
      const target = path.resolve(dir, parent);
      const loaded = load(isFile(target) ? target : target + '.json');
      const { references, unread, ...inherited } = loaded ?? {};
      Object.assign(result, inherited);
      // The aliases of a file that cannot be read matter only until another file replaces them.
      if (!loaded || unread) result.unread = true;
      else if (inherited.paths) result.unread = false;
    }
    const { baseUrl, paths } = isObject(data.compilerOptions) ? data.compilerOptions : {};
    if (typeof baseUrl === 'string') result.baseUrl = path.resolve(dir, baseUrl);
    if (isObject(paths)) Object.assign(result, { paths, pathsDir: dir, unread: false });
    if (Array.isArray(data.references)) {
      for (const reference of data.references) {
        if (typeof reference?.path !== 'string') continue;
        const target = path.resolve(dir, reference.path);
        result.references.push(isFile(target) ? target : path.join(target, 'tsconfig.json'));
      }
    }
    return result;
  }

  // Searches upward from a directory to the scanned directory for the first usable value.
  function search(dir, find) {
    for (;; dir = path.dirname(dir)) {
      const found = find(dir);
      if (found || dir === root || dir === path.dirname(dir)) return found;
    }
  }

  function settingsOf(dir) {
    if (!closest.has(dir)) {
      const found = search(dir, d => {
        for (const name of ['tsconfig.json', 'jsconfig.json']) {
          const file = path.join(d, name), options = load(file);
          if ((options ? options.unread : isFile(file)) && !warned.has(file)) {
            warned.add(file);
            warn(file, 'Could not read all path settings. Imports through path aliases may be missing.');
          }
          if (options) return options;
        }
      });
      closest.set(dir, found ? [found, ...found.references.map(load).filter(Boolean)] : []);
    }
    return closest.get(dir);
  }

  // Each lookup returns the file to examine, null when there is nothing to examine, or undefined
  // when it does not apply. The field alias states that a pattern describes the source as a local file.
  function fromSettings({ baseUrl, paths = {}, pathsDir }, source) {
    const valid = Object.fromEntries(Object.entries(paths).filter(([, targets]) => Array.isArray(targets)));
    const found = match(valid, source);
    if (!found) return { file: baseUrl && !path.isAbsolute(source) ? first(baseUrl, [source]) : undefined };
    const base = baseUrl ?? pathsDir;
    const targets = valid[found.key].filter(target => typeof target === 'string').map(target => fill(target, found.star));
    const packaged = target => path.resolve(base, target).split(path.sep).includes('node_modules');
    const alias = found.key !== '*';
    const file = first(base, targets.filter(target => !packaged(target)));
    // The pattern * matches every source, so its targets do not show that this one is a package.
    return { alias, file: file === undefined && alias && targets.some(packaged) ? null : file };
  }

  function fromImports(dir, source) {
    const scope = search(dir, d => {
      const pkg = manifestOf.get(path.join(d, 'package.json'));
      return pkg && { dir: d, pkg };
    });
    if (!isObject(scope?.pkg.imports)) return;
    const found = match(scope.pkg.imports, source);
    if (!found) return;
    const targets = targetsOf(scope.pkg.imports[found.key]);
    const file = first(scope.dir, targets.filter(local).map(target => fill(target, found.star)));
    return file === undefined && targets.some(target => !local(target)) ? null : file;
  }

  // A workspace package never produces a warning, because it can lead only to build output.
  function fromWorkspace(source) {
    const name = /^(?:@[^/]+\/)?[^/]+/.exec(source)?.[0];
    if (!workspace.has(name)) return;
    const { dir, pkg } = workspace.get(name);
    // Application code is not a test helper, so only a package that uses Playwright is followed.
    if (![pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some(deps => deps?.['@playwright/test'])) return null;
    const subpath = '.' + source.slice(name.length);
    let targets;
    if (pkg.exports !== undefined && pkg.exports !== null) {
      const mapped = isObject(pkg.exports) && Object.keys(pkg.exports).some(key => key.startsWith('.'));
      const entries = mapped ? pkg.exports : { '.': pkg.exports };
      const found = match(entries, subpath);
      targets = found ? targetsOf(entries[found.key]).filter(local).map(target => fill(target, found.star)) : [];
    } else if (subpath === '.') {
      targets = [pkg.module, pkg.main, './index'].filter(target => typeof target === 'string');
    } else targets = [subpath];
    return first(dir, targets) ?? null;
  }

  // Returns the file to examine, null when there is none, or undefined when the import cannot be followed.
  return function follow(from, specifier) {
    const source = specifier.replace(/\?.*$/s, '');
    const dir = path.dirname(from);
    if (/^\.\.?(?:\/|$)/.test(source)) {
      const file = resolveImport(dir, source);
      return !file || allowed(file) ? file : undefined;
    }
    if (!source || isBuiltin(source)) return null;
    let alias = /^(?:@\/|~\/|#)/.test(source), ignored = false;
    for (const options of settingsOf(dir)) {
      const result = fromSettings(options, source);
      if (result.file) return result.file;
      if (result.file === null) ignored = true;
      if (result.alias) alias = true;
    }
    for (const file of [source.startsWith('#') ? fromImports(dir, source) : undefined, fromWorkspace(source)]) {
      if (file) return file;
      if (file === null) ignored = true;
    }
    return alias && !ignored ? undefined : null;
  };
}

module.exports = { createResolver };
