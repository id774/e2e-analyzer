// inspect-source.cjs: Static inspection of Playwright source files.
//
// Description:
// Parses test, imported, and configuration files without evaluating them,
// recognizes tests, reports risky patterns and ineffective checks, reviews
// settings, and collects the paths of imports, the positions of tests, and
// assertion evidence for the layer suggestions.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Collect the test directories that a configuration names. Report an ignored
//      failure also when the error handler only returns a fixed value or nothing.
// v1.1 2026-12-29
//      Collect the paths that a source file imports, and recognize custom test
//      functions, other names of a test function, and more test runners. Report
//      checks that cannot fail a test, read the settings to review, and record
//      the positions of tests and fixed waits. Follow awaited locators, and
//      merge the projects of defineConfig. Leave out unused test directories.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const { parse } = require('@babel/parser');
const { matchers } = require('./inspect-results.cjs');

const member = n => ['MemberExpression', 'OptionalMemberExpression'].includes(n?.type);
const call = n => ['CallExpression', 'OptionalCallExpression'].includes(n?.type);
const functionTypes = ['ArrowFunctionExpression', 'FunctionExpression'];
const action = new Set(['click', 'dblclick', 'tap', 'hover', 'fill', 'clear', 'check', 'uncheck',
  'setChecked', 'selectOption', 'selectText', 'dragTo', 'dragAndDrop']);
const runners = new Set(['vitest', '@jest/globals', 'mocha', 'node:test', 'bun:test',
  'ava', 'tap', 'tape', 'uvu', 'qunit', '@japa/runner']);
const testMembers = new Set(['only', 'skip', 'fixme', 'fail', 'describe']);
const navigation = new Set(['goto', 'reload', 'goBack', 'goForward', 'waitForURL', 'waitForNavigation', 'setContent']);
const direct = source => /^(?:@?playwright\/test|@playwright\/experimental-ct-[\w-]+)$/.test(source);
const fixture = source => /^(?:\.|~\/|@\/|#)/.test(source) || /(?:^|\/)fixtures?(?:[./-]|$)/.test(source);

function literal(node) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

function name(node) {
  const key = node.property ?? node.key;
  return (!node.computed && key?.name) || literal(key);
}

function chain(node) {
  if (node?.type === 'Identifier') return node.name;
  if (member(node)) return chain(node.object) + '.' + name(node);
  return '';
}

// Returns the literal path of an import that loads code. Type-only imports are erased before a run.
function importedPath(node) {
  if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type)) {
    const typeOnly = item => (item.importKind ?? item.exportKind) === 'type';
    if (!typeOnly(node) && !(node.specifiers?.length && node.specifiers.every(typeOnly))) return node.source?.value;
  }
  if (node.type === 'TSImportEqualsDeclaration' && node.importKind !== 'type') return literal(node.moduleReference.expression);
  if (call(node) && (node.callee.type === 'Import' || node.callee.name === 'require')) return literal(node.arguments[0]);
}

// Returns the expression without type annotations and parentheses.
const unwrap = node => ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion',
  'ParenthesizedExpression'].includes(node?.type) ? unwrap(node.expression) : node;

// Returns the members that lead from a test function to the expression, such as describe and only.
// The list is empty for a test function itself. Other expressions give undefined. The map tests
// holds these lists for the known names.
function testPath(expression, { tests, namespaces, mergers }) {
  const node = unwrap(expression);
  if (node?.type === 'Identifier') return tests.get(node.name);
  if (call(node)) {
    const callee = unwrap(node.callee);
    const merger = member(callee) && name(callee) === 'mergeTests' ? namespaces.has(callee.object.name)
      : mergers.has(callee.name);
    if (merger) return [];
    const path = testPath(callee, { tests, namespaces, mergers });
    return path?.length === 1 && path[0] === 'extend' ? [] : undefined;
  }
  if (!member(node)) return;
  // A computed name stays unknown, so that it cannot be mistaken for the test function itself.
  const key = name(node) || '?';
  if (key === 'test' && namespaces.has(node.object.name)) return [];
  const path = testPath(node.object, { tests, namespaces, mergers });
  return path && !(key === 'test' && !path.length) ? [...path, key] : undefined;
}

// Records the names that a variable declaration gives to a test function or its members.
function registerAlias({ id, init }, names) {
  const path = testPath(init, names);
  if (id.type === 'Identifier' && path) names.tests.set(id.name, path);
  for (const prop of id.type === 'ObjectPattern' ? id.properties : []) {
    if (prop.value?.type !== 'Identifier') continue;
    const key = name(prop);
    if (path) names.tests.set(prop.value.name, [...path, key || '?']);
    else if (key === 'test' && names.namespaces.has(init?.name)) names.tests.set(prop.value.name, []);
  }
}

// Returns the names that a declaration or a parameter introduces.
function declaredNames(node) {
  if (node?.type === 'Identifier') return [node.name];
  const parts = node?.properties ?? node?.elements ?? [node?.left ?? node?.argument ?? node?.value];
  return parts.filter(Boolean).flatMap(declaredNames);
}

// Adds the imported functions that are called like test functions outside of a test, directly or
// through a name that is derived from them. Functions are skipped, except for the callbacks of
// describe, forEach, and map, because the others run later. Returns whether the file calls the
// global describe or it function of another test runner.
function recognizeTests(program, names, isFunction) {
  const { imported, custom, resolve } = names;
  const declared = new Set(imported.map(item => item.local)), called = new Set();
  const known = { ...names, tests: new Map(names.tests) };
  // A derived name leads back to the imported function that it comes from.
  const origin = new Map([...custom].map(item => [item, item]));
  function originOf(expression) {
    const node = unwrap(expression);
    return node.type === 'Identifier' ? origin.get(node.name) : originOf(node.object ?? node.callee);
  }
  function visit(node, candidates) {
    if (!node?.type || node.type === 'ClassBody') return;
    if (['VariableDeclarator', 'FunctionDeclaration', 'ClassDeclaration', 'TSImportEqualsDeclaration'].includes(node.type))
      for (const id of declaredNames(node.id)) declared.add(id);
    if (node.params) return;
    if (node.type === 'VariableDeclarator') {
      registerAlias(node, known);
      if (testPath(node.init, candidates)) {
        registerAlias(node, candidates);
        for (const id of declaredNames(node.id)) origin.set(id, originOf(node.init));
      }
    }
    if (call(node)) {
      const args = node.arguments, parts = chain(node.callee).split('.');
      const path = testPath(node.callee, candidates);
      if (path && (!path.length || testMembers.has(path[0])) &&
          ['StringLiteral', 'TemplateLiteral'].includes(resolve(args[0])?.type) &&
          isFunction(args.at(-1))) names.tests.set(originOf(node.callee), []);
      if (['describe', 'it'].includes(parts[0])) called.add(parts[0]);
      if (path?.includes('describe') || testPath(node.callee, known)?.includes('describe') ||
          parts.some(part => part.startsWith('describe')) || ['forEach', 'map'].includes(parts.at(-1))) {
        for (const fn of args) {
          if (!functionTypes.includes(fn.type)) continue;
          const params = fn.params.flatMap(declaredNames);
          for (const param of params) declared.add(param);
          const inner = new Map(candidates.tests);
          for (const param of params) inner.delete(param);
          visit(fn.body, { ...candidates, tests: inner });
        }
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => visit(child, candidates));
      else if (value?.type) visit(value, candidates);
    }
  }
  visit(program, { tests: new Map([...custom].map(item => [item, []])), namespaces: new Set(), mergers: new Set() });
  return [...called].some(item => !declared.has(item));
}

// Only follow literal declarations. Never evaluate a file, dynamic property, or import.
function bindings(body, result, selected) {
  const values = new Map(), tests = new Map([['test', []]]), namespaces = new Set(), mergers = new Set();
  const expects = new Set(['expect']);
  const configs = new Set(['defineConfig']), exports = [];
  const imported = [], custom = new Set();
  let otherRunner = false;
  function bind(source, original, local) {
    if (runners.has(source)) otherRunner = true;
    if (local) imported.push({ original, local, source });
    if (local === 'test') tests.delete(local);
    if (local === 'expect') expects.delete(local);
    if (!direct(source) && !fixture(source)) return;
    if (direct(source)) result.playwright = true;
    if (original === '*' || original === 'default') namespaces.add(local);
    // A fixture can be exported under any name, so also accept one that is imported as test.
    if (original === 'test' || (original === 'default' && direct(source)) ||
        (local === 'test' && (original !== '*' || direct(source)))) {
      result.playwright = true;
      tests.set(local, []);
    }
    if (original === 'mergeTests') mergers.add(local);
    if (original === 'defineConfig') configs.add(local);
    if (original === 'expect') expects.add(local);
  }
  for (const statement of body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (!node) continue;
    if (node.type === 'ExportDefaultDeclaration') exports.push(node.declaration);
    if (node.type === 'TSExportAssignment') exports.push(node.expression);
    const assign = node.expression;
    if (assign?.type === 'AssignmentExpression' && ['module.exports', 'exports.default'].includes(chain(assign.left)))
      exports.push(assign.right);
    if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
      if (!node.specifiers.length) bind(node.source.value);
      for (const part of node.specifiers) {
        if (part.importKind === 'type') continue;
        const original = part.imported?.name ?? (part.type === 'ImportDefaultSpecifier' ? 'default' : '*');
        bind(node.source.value, original, part.local.name);
      }
    }
    if (call(assign) && assign.callee.name === 'require' && literal(assign.arguments[0]))
      bind(literal(assign.arguments[0]));
    if (node.type !== 'VariableDeclaration') continue;
    for (const { id, init } of node.declarations) {
      if (id.type === 'Identifier' && node.kind === 'const') values.set(id.name, init);
      const req = member(init) ? init.object : init;
      if (call(req) && req.callee.name === 'require' && literal(req.arguments[0])) {
        const source = literal(req.arguments[0]);
        if (id.type === 'Identifier') bind(source, member(init) ? name(init) : '*', id.name);
        for (const prop of id.properties ?? []) {
          if (prop.value?.type === 'Identifier') bind(source, name(prop), prop.value.name);
        }
      }
    }
  }
  function resolve(node) {
    for (let depth = 0; depth < 16; depth++) {
      if (node?.type === 'Identifier' && values.has(node.name)) node = values.get(node.name);
      else if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion'].includes(node?.type))
        node = node.expression;
      else return node;
    }
  }
  if (otherRunner && !result.playwright) result.otherRunner = true;
  // Playwright runs every test file in a selected directory, so it does not matter there which
  // file or package provides a test function.
  if (selected && !otherRunner) for (const { original, local } of imported) {
    if (original === 'test' || local === 'test') tests.set(local, []);
    if (original === 'mergeTests') mergers.add(local);
    if (original === 'expect') expects.add(local);
    if (original === '*' || original === 'default') namespaces.add(local);
    if (![original, local].some(item => item?.startsWith('describe'))) custom.add(local);
  }
  if (result.playwright) mergers.add('mergeTests');
  return { tests, configs, exports, resolve, namespaces, mergers, expects, imported, custom };
}

function inspectConfig({ exports, configs, resolve }, result) {
  const seen = new Map();
  let inherited = false;
  // Returns whether the value sets testDir. A value that cannot be read counts as setting it,
  // because the file selection is already reported as approximate in that case.
  function visit(arg) {
    const node = resolve(arg);
    if (!node) return true;
    if (seen.has(node)) return seen.get(node);
    seen.set(node, false);
    if (call(node) && configs.has(node.callee.name ?? name(node.callee)))
      return node.arguments.map(value => visit(value)).includes(true);
    if (node.type === 'ArrayExpression') {
      for (const item of node.elements) {
        if (item?.type === 'SpreadElement') visit(item.argument);
        else if (item && !visit(item)) inherited = true;
      }
      return false;
    }
    if (node.type !== 'ObjectExpression') {
      result.dynamic = true;
      seen.set(node, true);
      return true;
    }
    let own = false;
    for (const prop of node.properties) {
      if (prop.type === 'SpreadElement') { own = visit(prop.argument) || own; continue; }
      const key = name(prop), value = resolve(prop.value);
      if (key === 'testDir') {
        own = true;
        const dir = literal(value);
        if (dir) {
          result.testDirs.push(dir);
          result.namedDirs.push(dir);
        } else result.dynamic = true;
      }
      if (key === 'projects') visit(value);
      if (key === 'testMatch' || key === 'testIgnore' || !key) result.dynamic = true;
      if (key === 'reporter') {
        for (const entry of value?.elements ?? []) {
          const pair = resolve(entry)?.elements;
          if (literal(resolve(pair?.[0])) !== 'json') continue;
          const output = resolve(pair[1])?.properties?.find(p => name(p) === 'outputFile');
          const file = literal(resolve(output?.value));
          if (file) result.reportFiles.push(file);
        }
      }
    }
    seen.set(node, own);
    return own;
  }
  if (!exports.length) result.dynamic = true;
  const own = exports.map(value => visit(value)).includes(true);
  // A project without testDir uses the directory of the config file when the config sets none.
  if (inherited && !own) result.testDirs.push('.');
  result.testDirs = [...new Set(result.testDirs)];
  result.reportFiles = [...new Set(result.reportFiles)];
}

const settingRules = [
  ['retries', value => value >= 3],
  ['workers', value => value === 1],
  ['timeout', value => value === 0 || value > 120000],
];
const settingOrder = ['retries', 'workers', 'timeout', 'forbidOnly', 'trace'];

// Returns whether the file uses the objects of its exported configuration anywhere else. Such a use can
// change them, as config.projects.push() does.
function usedElsewhere(body, exported, { configs, resolve }) {
  const reached = new Set();
  const children = node => Object.entries(node).filter(([key]) => key !== 'id' && (node.computed || !['key', 'property'].includes(key)))
    .flatMap(([, value]) => value).filter(value => value?.type);
  function reach(node) {
    for (const item of [node, resolve(node)]) if (item && !reached.has(item)) {
      reached.add(item);
      children(item).forEach(reach);
    }
  }
  reach(exported);
  const isObject = node => ['ObjectExpression', 'ArrayExpression'].includes(node?.type) ||
    (call(node) && configs.has(node.callee.name ?? name(node.callee)));
  const uses = node => !reached.has(node) && (node.type === 'Identifier'
    ? isObject(resolve(node)) && reached.has(resolve(node)) : children(node).some(uses));
  return body.some(uses);
}

// Reads the settings that can slow a suite down or hide a failure. A value can have several
// branches, because both sides of a condition are read. An object is a map from each name to the
// nodes that can provide its value. Neither the configuration nor an import is evaluated.
function reviewSettings({ exports, configs, imported, resolve }, body, result) {
  const values = new Map(), objects = new Map();
  const unknown = { values: [], unset: false, unknown: true, conditional: false };
  const empty = { fields: new Map(), opaque: false };
  const unreadable = { fields: new Map(), opaque: true };
  // The fallback stands for a node that refers to itself.
  function once(cache, node, fallback, compute) {
    if (!cache.has(node)) {
      cache.set(node, fallback);
      cache.set(node, compute());
    }
    return cache.get(node);
  }
  const union = (branches, conditional) => ({
    values: [...new Set(branches.flatMap(branch => branch.values))],
    unset: branches.some(branch => branch.unset), unknown: branches.some(branch => branch.unknown),
    conditional: conditional || branches.some(branch => branch.conditional),
  });
  const isUndefined = node => node?.type === 'Identifier' && node.name === 'undefined';

  function read(arg) {
    const node = resolve(arg);
    if (['NumericLiteral', 'StringLiteral', 'BooleanLiteral'].includes(node?.type)) return { ...unknown, values: [node.value], unknown: false };
    if (literal(node) !== undefined) return { ...unknown, values: [literal(node)], unknown: false };
    if (isUndefined(node)) return { ...unknown, unset: true, unknown: false };
    if (!node) return unknown;
    return once(values, node, unknown, () => {
      if (node.type === 'ConditionalExpression') return union([read(node.consequent), read(node.alternate)], true);
      if (node.type === 'LogicalExpression') return union([read(node.left), read(node.right)], true);
      if (node.type === 'BinaryExpression' && ['*', '+'].includes(node.operator)) {
        const left = read(node.left), right = read(node.right);
        const numbers = [left, right].every(side => !side.unset && side.values.every(value => typeof value === 'number'));
        if (!numbers) return unknown;
        const results = left.values.flatMap(a => right.values.map(b => node.operator === '*' ? a * b : a + b));
        return { ...union([left, right]), values: [...new Set(results)] };
      }
      // The trace setting can also be an object with a mode.
      if (node.type === 'ObjectExpression') {
        const { fields } = objectOf(node);
        return fields.has('mode') ? readField(fields.get('mode')) : unknown;
      }
      return unknown;
    });
  }
  function readField(field) {
    const branches = field.nodes.map(read);
    if (field.unset) branches.push({ ...unknown, unset: true, unknown: false });
    return union(branches, field.conditional);
  }

  const fromPlaywright = (local, original) => imported.some(item => item.local === local && item.original === original && direct(item.source));
  function isDevice(node) {
    if (!member(node)) return false;
    const { object } = node;
    return fromPlaywright(object.name, 'devices') || (member(object) && name(object) === 'devices' && fromPlaywright(object.object.name, '*'));
  }
  // Returns the objects that an expression can stand for.
  function branchesOf(arg) {
    const node = resolve(arg);
    if (!node) return [unreadable];
    return once(objects, node, [unreadable], () => {
      if (node.type === 'ConditionalExpression') return [...branchesOf(node.consequent), ...branchesOf(node.alternate)];
      if (node.type === 'LogicalExpression')
        return [...(node.operator === '&&' ? [empty] : branchesOf(node.left)), ...branchesOf(node.right)];
      // The settings of a device never include a reviewed setting.
      if (isUndefined(node) || ['NullLiteral', 'BooleanLiteral'].includes(node.type) || isDevice(node)) return [empty];
      if (node.type === 'ObjectExpression') {
        let state = empty;
        for (const prop of node.properties) {
          const key = prop.type !== 'SpreadElement' && name(prop);
          if (prop.type === 'SpreadElement') state = extend(state, prop.argument);
          else if (!key) state = { ...state, opaque: true };
          else state = { ...state, fields: new Map(state.fields).set(key, { nodes: [prop.value ?? prop], at: prop }) };
        }
        return [state];
      }
      if (call(node) && configs.has(node.callee.name ?? name(node.callee))) return [node.arguments.reduce(mergeConfig, empty)];
      return [unreadable];
    });
  }
  const objectOf = arg => extend(empty, arg);
  // Adds the properties of an object to those before it, in the same way as a spread.
  function extend(state, arg) {
    const branches = branchesOf(arg);
    const opaque = state.opaque || branches.some(branch => branch.opaque);
    if (branches.length === 1) return { fields: new Map([...state.fields, ...branches[0].fields]), opaque };
    const fields = new Map(state.fields);
    for (const key of new Set(branches.flatMap(branch => [...branch.fields.keys()]))) {
      const found = branches.map(branch => branch.fields.get(key) ?? state.fields.get(key));
      fields.set(key, {
        nodes: [...new Set(found.flatMap(field => field?.nodes ?? []))], conditional: true,
        unset: found.some(field => !field || field.unset), at: branches.find(branch => branch.fields.has(key)).fields.get(key).at,
      });
    }
    return { fields, opaque };
  }
  // Expresses a field with several branches as one node, so that it can be spread.
  const choice = ({ nodes, unset }) => [...nodes, ...(unset ? [{ type: 'Identifier', name: 'undefined' }] : [])]
    .reduce((consequent, alternate) => ({ type: 'ConditionalExpression', consequent, alternate }));
  const mergeUse = (before, after) => ({ type: 'ObjectExpression',
    properties: [before, after].map(field => ({ type: 'SpreadElement', argument: choice(field) })) });
  // Adds an object to those before it in the same way as defineConfig, which merges the use objects
  // and the projects with the same name and replaces the other values that are reviewed.
  function mergeConfig(state, arg) {
    const merged = extend(state, arg);
    for (const key of ['use', 'projects']) {
      const before = state.fields.get(key), after = merged.fields.get(key);
      if (!before || after === before) continue;
      const node = key === 'use' ? mergeUse(before, after) : { type: 'MergedProjects', before, after };
      merged.fields.set(key, { at: after.at, nodes: [node] });
    }
    return merged;
  }
  // Returns the name of a project, or undefined when it is not one known value.
  function projectName({ fields }) {
    if (!fields.has('name')) return '';
    const { values: [value, ...others], unset, unknown } = readField(fields.get('name'));
    return others.length || unset || unknown ? undefined : value;
  }
  function mergeProjects({ before, after }) {
    const [projects, overrides] = [before, after].map(field => field.nodes.flatMap(projectsOf));
    const merged = projects.map(project => {
      const name = projectName(project), i = name === undefined ? -1 : overrides.findIndex(item => projectName(item) === name);
      if (i < 0) return project;
      const [{ fields, opaque }] = overrides.splice(i, 1);
      const result = { fields: new Map([...project.fields, ...fields]), opaque: project.opaque || opaque };
      const before = project.fields.get('use'), after = fields.get('use');
      if (before && after) result.fields.set('use', { at: after.at, nodes: [mergeUse(before, after)] });
      return result;
    });
    return [...merged, ...overrides];
  }
  function projectsOf(arg) {
    const node = resolve(arg);
    if (node?.type === 'MergedProjects') return mergeProjects(node);
    if (node?.type === 'ArrayExpression') return node.elements.filter(Boolean)
      .flatMap(item => item.type === 'SpreadElement' ? projectsOf(item.argument) : [objectOf(item)]);
    if (node?.type === 'ConditionalExpression') return [...projectsOf(node.consequent), ...projectsOf(node.alternate)];
    if (node?.type === 'LogicalExpression') return [...(node.operator === '&&' ? [] : projectsOf(node.left)), ...projectsOf(node.right)];
    return isUndefined(node) ? [] : [unreadable];
  }

  // Returns the test directory of an object, null when it sets none, or undefined when it is not certain.
  function dirOf({ fields, opaque }) {
    const field = fields.get('testDir');
    if (opaque || field?.conditional) return;
    return field ? literal(resolve(field.nodes[0])) || undefined : null;
  }
  // Returns the elements of an array and of the arrays spread in it, with undefined for an unreadable part.
  function elementsOf(arg) {
    const node = resolve(arg);
    if (node?.type !== 'ArrayExpression') return [undefined];
    return node.elements.flatMap(item => item?.type === 'SpreadElement' ? elementsOf(item.argument) : [item]);
  }
  // Returns the test directories that Playwright uses, or undefined when they are not certain.
  // A test that is left out by mistake would be missed silently, so every doubt counts.
  function usedDirs() {
    const node = resolve(exports[0]);
    if (exports.length !== 1 || (call(node) && node.arguments.length > 1) ||
        usedElsewhere(body, exports[0], { configs, resolve })) return;
    const top = objectOf(node), common = dirOf(top), field = top.fields.get('projects');
    if (common === undefined) return;
    if (!field) return [common ?? '.'];
    if (field.conditional) return;
    const dirs = elementsOf(field.nodes[0]).map(item => item ? dirOf(objectOf(item)) : undefined);
    // Without a project, Playwright runs no test, and the directory of the top level is still scanned.
    return !dirs.length || dirs.includes(undefined) ? undefined : dirs.map(dir => dir ?? common ?? '.');
  }

  const found = new Map();
  function add(setting, state, at, { values, conditional } = { values: [] }) {
    const { line, column } = at.loc.start, key = [line, column, setting].join(':');
    if (!found.has(key)) found.set(key, { setting, state, line, column: column + 1, values, conditional: Boolean(conditional) });
  }
  // A condition whose branches all have the same value does not change it.
  const settle = field => {
    const value = readField(field);
    return { ...value, conditional: value.conditional && (value.unknown || value.values.length + value.unset > 1) };
  };
  for (const exported of exports) {
    const top = objectOf(exported), node = resolve(exported) ?? exported;
    const start = [node, ...(node.arguments ?? []).map(resolve)].find(item => item?.type === 'ObjectExpression') ?? node;
    const projects = top.fields.has('projects') ? top.fields.get('projects').nodes.flatMap(projectsOf) : [];
    for (const { fields } of [top, ...projects]) for (const [setting, matches] of settingRules) {
      if (!fields.has(setting)) continue;
      const value = settle(fields.get(setting));
      if (value.values.some(matches)) add(setting, 'review', fields.get(setting).at, value);
      else if (value.unknown) add(setting, 'unknown', fields.get(setting).at, value);
    }
    const only = top.fields.get('forbidOnly');
    if (!only) add('forbidOnly', top.opaque ? 'unknown' : 'review', start);
    else {
      // An expression that cannot be read, such as !!process.env.CI, sets the option on a condition.
      const value = settle(only);
      if (!value.unknown && value.values.every(item => item === false)) add('forbidOnly', 'review', only.at, value);
    }
    // One recorded trace anywhere is enough, so all places are judged together.
    const traces = [top, ...projects].map(({ fields, opaque }) => {
      const use = fields.has('use') ? objectOf(choice(fields.get('use'))) : empty;
      const field = use.fields.get('trace'), value = field ? settle(field) : { values: [], unknown: false };
      return { field, value, opaque: opaque || use.opaque || value.unknown };
    });
    if (traces.some(({ value }) => value.values.some(item => item !== 'off'))) continue;
    add('trace', traces.some(item => item.opaque) ? 'unknown' : 'review', traces[0].field?.at ?? start, traces[0].value);
  }
  const dirs = usedDirs();
  // Keep the order of the file, and add a default directory that no value in the file states.
  if (dirs) result.testDirs = [...new Set([...result.testDirs, ...dirs])].filter(dir => dirs.includes(dir));
  result.settings = [...found.values()].sort((a, b) => a.line - b.line || a.column - b.column ||
    settingOrder.indexOf(a.setting) - settingOrder.indexOf(b.setting));
}

// Keep the vocabulary closed. Only file/line/column point to the local code.
// Do not copy test titles, expected values, selectors, URLs or unknown matchers.
const checks = new Map([['CHECK_TOTAL','total'], ['CHECK_STATUS','status'],
  ['CHECK_COUNT','count'], ['CHECK_CART','cart']]);
const domMatchers = new Set([
  'toBeAttached', 'toBeChecked', 'toBeDisabled', 'toBeEditable', 'toBeEmpty', 'toBeEnabled',
  'toBeFocused', 'toBeHidden', 'toBeInViewport', 'toBeVisible', 'toContainClass', 'toContainText',
  'toHaveAccessibleDescription', 'toHaveAccessibleErrorMessage', 'toHaveAccessibleName', 'toHaveAttribute',
  'toHaveClass', 'toHaveCount', 'toHaveCSS', 'toHaveId', 'toHaveJSProperty', 'toHaveRole',
  'toHaveScreenshot', 'toHaveText', 'toHaveTitle', 'toHaveURL', 'toHaveValue', 'toHaveValues', 'toMatchAriaSnapshot',
]);
const topics = new Set(['total', 'count', 'status', 'quantity', 'discount', 'shipping', 'payment', 'order', 'cart']);
const signals = new Set([...topics, 'navigation', 'click', 'fill', 'select', 'uiAction', 'request',
  'dom', 'http', 'calculation', 'input', 'url', 'visual', 'visibility', 'negated', 'parameterized']);
const isLayerSignal = value => signals.has(value);
const isLayerMatcher = value => matchers.has(value) || checks.has(value) || value === 'other';

function addTopics(text, facts) {
  for (const word of text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/)) {
    if (topics.has(word)) facts.add(word);
    if (word === 'orders') facts.add('order');
    if (word === 'qty') facts.add('quantity');
    if (word === 'coupon') facts.add('discount');
    if (['calculate','compute','sum','round'].includes(word)) facts.add('calculation');
  }
}

function assertion(node, names) {
  const { callee, arguments: args } = node;
  if (callee.name === 'verify' && checks.has(literal(args[0]))) {
    return { matcher: literal(args[0]), actual: args[2] };
  }
  if (!member(callee)) return;
  let base = callee.object, negated = false;
  while (member(base) && ['not','resolves','rejects'].includes(name(base))) {
    if (name(base) === 'not') negated = true;
    base = base.object;
  }
  if (!call(base)) return;
  const root = chain(base.callee).replace(/\.(soft|poll)$/, '');
  if (!names.expects.has(root) && !(root.endsWith('.expect') && names.namespaces.has(root.slice(0,-7)))) return;
  const matcher = name(callee);
  return { matcher: isLayerMatcher(matcher) ? matcher : 'other', actual: base.arguments[0], negated };
}

// Approximate source order, not execution order. Keep prior activity separate
// from the value being checked, so a click doesn't turn later arithmetic into a DOM read.
function collectAssertions(fn, repeated, names, file, output) {
  const prior = new Set(repeated ? ['parameterized'] : []);
  const reads = new Set(['locator','innerText','innerHTML','textContent','inputValue','getAttribute',
    'isVisible','isHidden','isChecked','isEnabled','count','allTextContents','allInnerTexts']);
  function visit(node, locals) {
    if (!node?.type || node.type === 'FunctionDeclaration') return;
    if (node.type === 'BlockStatement' || node.params) locals = new Map(locals);
    const facts = new Set();
    if (node.type === 'Identifier') {
      addTopics(node.name, facts);
      for (const fact of locals.get(node.name) ?? []) facts.add(fact);
    }
    if (node.type === 'BinaryExpression' && ['+','-','*','/','%','**'].includes(node.operator)) facts.add('calculation');
    const check = call(node) && assertion(node, names);
    // Don't inspect an assertion's expected values or any custom error message.
    if (check) {
      const { matcher, actual, negated } = check;
      const value = visit(actual, locals);
      const evidence = new Set([...prior, ...(value ?? [])]);
      if (checks.has(matcher)) evidence.add(checks.get(matcher));
      if (domMatchers.has(matcher)) evidence.add('dom');
      if (matcher === 'toBeOK') evidence.add('http');
      if (matcher === 'toHaveURL') evidence.add('url');
      if (matcher === 'toHaveScreenshot') evidence.add('visual');
      if (['toHaveValue','toHaveValues','toBeChecked'].includes(matcher)) evidence.add('input');
      if (['toBeVisible','toBeHidden','toBeInViewport'].includes(matcher)) evidence.add('visibility');
      if (['toHaveCount','toHaveLength'].includes(matcher)) evidence.add('count');
      if (negated) evidence.add('negated');
      const {line, column} = node.loc.start;
      output.push({file, line, column: column + 1, matcher, signals: [...evidence]});
      return facts;
    }
    if (node.type === 'VariableDeclarator') {
      const value = visit(node.init, locals);
      if (node.id.type === 'Identifier') locals.set(node.id.name, value);
      for (const prop of node.id.properties ?? []) {
        if (prop.value?.type === 'Identifier') locals.set(prop.value.name, value);
      }
      return;
    }
    if (node.type === 'ForOfStatement' && node.left.type === 'VariableDeclaration') {
      const element = node.left.declarations[0].id;
      const loop = new Map(locals);
      const source = visit(node.right, locals);
      if (element.type === 'Identifier') loop.set(element.name, source);
      visit(node.body, loop);
      return;
    }
    function merge(child) {
      for (const fact of visit(child, locals) ?? []) facts.add(fact);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'property' && member(node) && !node.computed) addTopics(value.name ?? '', facts);
      else if (Array.isArray(value)) value.forEach(merge);
      else if (value?.type) merge(value);
    }
    if (call(node) && member(node.callee)) {
      const method = name(node.callee);
      if (navigation.has(method)) prior.add('navigation');
      if (action.has(method)) {
        prior.add(method === 'selectOption' ? 'select' : ['click','fill'].includes(method) ? method : 'uiAction');
      }
      if (reads.has(method) || method?.startsWith('getBy')) {
        facts.add('dom');
        if (method === 'getByTestId') addTopics(literal(node.arguments[0]) ?? '', facts);
      }
      if (method === 'url') facts.add('url');
      if (['get','post','put','patch','delete','fetch','head'].includes(method) &&
          /(^|\.)(api|request)$/.test(chain(node.callee.object))) {
        prior.add('request');
        facts.add('http');
      }
    }
    return facts;
  }
  visit(fn.body, new Map());
}

const asyncMatchers = new Set([...domMatchers, 'toBeOK', 'toPass']);
const inputs = ['press', 'pressSequentially', 'type', 'setInputFiles', 'dispatchEvent'];
const asyncMethods = new Set([...action, ...navigation, ...inputs, 'scrollIntoViewIfNeeded', 'focus', 'blur', 'waitFor',
  'waitForTimeout', 'waitForLoadState', 'waitForSelector', 'waitForResponse', 'waitForRequest', 'waitForEvent', 'waitForFunction']);
const instantReads = new Set(['isVisible', 'isHidden', 'isEnabled', 'isDisabled', 'isChecked', 'isEditable', 'textContent',
  'innerText', 'inputValue', 'getAttribute', 'count', 'allTextContents', 'allInnerTexts']);
// A wait alone does not operate the page.
const operating = new Set([...action, ...navigation, ...inputs].filter(method => !method.startsWith('waitFor')));
// These calls fail when the expected state is missing. Saving the state is the purpose of a setup test.
const proofs = new Set(['waitFor', 'waitForURL', 'waitForSelector', 'waitForResponse', 'waitForRequest', 'waitForEvent',
  'waitForFunction', 'storageState']);
const playwrightObjects = new Set(['page', 'context', 'browser', 'request']);
const standardObjects = new Set(['Array', 'ArrayBuffer', 'BigInt', 'Boolean', 'DataView', 'Date', 'Error', 'Intl', 'JSON', 'Map',
  'Math', 'Number', 'Object', 'Promise', 'RangeError', 'Reflect', 'RegExp', 'Set', 'String', 'Symbol', 'TypeError', 'Uint8Array',
  'WeakMap', 'WeakSet', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'isFinite', 'isNaN', 'parseFloat',
  'parseInt', 'console', 'process', 'setTimeout']);
// Methods that return a locator or a list of locators.
const locatorMethods = /^(?:locator|frameLocator|contentFrame|getBy\w+|filter|first|last|nth|and|or|all)$/;
const fixedLiterals = new Set(['NullLiteral', 'BooleanLiteral', 'NumericLiteral', 'BigIntLiteral', 'StringLiteral', 'RegExpLiteral']);
// Returns whether an expression has the same value each time and calls nothing.
function isFixed(expression) {
  const node = unwrap(expression);
  switch (node.type) {
    case 'Identifier': return ['undefined', 'NaN', 'Infinity'].includes(node.name);
    case 'UnaryExpression': return isFixed(node.argument);
    case 'TemplateLiteral': return !node.expressions.length;
    case 'ArrayExpression': return node.elements.every(item => !item || isFixed(item));
    case 'ObjectExpression': return node.properties.every(item => item.type === 'ObjectProperty' &&
      (!item.computed || isFixed(item.key)) && isFixed(item.value));
    default: return fixedLiterals.has(node.type);
  }
}
const literals = new Set(['ArrayExpression', 'StringLiteral', 'TemplateLiteral', 'NumericLiteral', 'RegExpLiteral']);
// Methods that call the function they receive.
const iterators = new Set(['forEach', 'map', 'flatMap', 'filter', 'find', 'some', 'every', 'reduce', 'then', 'catch', 'finally']);

// Reports checks that cannot fail a test. Only an imported expect and a recognized page or locator are
// considered, because other test libraries have synchronous functions with the same names. The map paths
// holds the calls of test functions with their members, and declared the counted tests with a callback.
function inspectChecks(program, { imported, paths, declared, selected }) {
  const expects = new Set(), namespaces = new Set();
  let known = false;
  for (const { original, local, source } of imported) {
    if (runners.has(source) || !(selected || direct(source) || fixture(source))) continue;
    if ([original, local].includes('expect')) expects.add(local);
    if (['*', 'default'].includes(original)) namespaces.add(local);
    if ([original, local].some(item => ['test', 'expect'].includes(item)) ||
        (direct(source) && ['*', 'default'].includes(original))) known = true;
  }

  // Each scope maps a name to its constant value or function. Other declarations hide outer names.
  const scopes = new Map();
  function enter(node, parent) {
    if (scopes.has(node)) return scopes.get(node);
    const names = new Map(), scope = { names, parent };
    const hide = pattern => { for (const id of declaredNames(pattern)) names.set(id, { scope }); };
    function declare(statement) {
      const item = ['ExportNamedDeclaration', 'ExportDefaultDeclaration'].includes(statement?.type) ? statement.declaration : statement;
      if (item?.type === 'VariableDeclaration') for (const { id, init } of item.declarations) {
        if (item.kind === 'const' && id.type === 'Identifier') names.set(id.name, { scope, value: init });
        else hide(id);
      }
      if (item?.type === 'FunctionDeclaration' && item.id) names.set(item.id.name, { scope, value: item });
      if (item?.type === 'ClassDeclaration' && item.id) hide(item.id);
    }
    if (node.params) {
      if (node.type === 'FunctionExpression' && node.id) names.set(node.id.name, { scope, value: node });
      node.params.forEach(hide);
    } else if (['Program', 'BlockStatement', 'StaticBlock'].includes(node.type)) node.body.forEach(declare);
    else if (node.type === 'SwitchStatement') node.cases.forEach(item => item.consequent.forEach(declare));
    else if (['ForStatement', 'ForOfStatement', 'ForInStatement'].includes(node.type)) declare(node.init ?? node.left);
    else if (node.type === 'CatchClause' && node.param) hide(node.param);
    else return parent;
    if (node.type === 'Program') for (const item of imported) names.set(item.local, { module: item });
    scopes.set(node, scope);
    return scope;
  }
  function find(id, scope) {
    for (let current = scope; current; current = current.parent) if (current.names.has(id)) return current.names.get(id);
  }
  // Returns the function that an expression names, together with the scope of its declaration.
  function functionOf(expression, scope) {
    for (let node = unwrap(expression), depth = 0; node && depth < 16; depth++) {
      if (node.params) return { node, scope };
      const entry = node.type === 'Identifier' && find(node.name, scope);
      if (!entry?.value) return;
      node = unwrap(entry.value);
      ({ scope } = entry);
    }
  }

  const isPage = node => (node?.type === 'Identifier' && node.name === 'page') || (member(node) && name(node) === 'page');
  // Returns whether a chain of calls contains a locator, or starts from a constant that holds one.
  function hasLocator(expression, scope, seen = new Set()) {
    let node = unwrap(expression), query = false;
    while (call(node) || (member(node) && !isPage(node)) || node?.type === 'AwaitExpression') {
      if (node.type === 'AwaitExpression') {
        // Waiting for a locator returns the locator, but other methods return a value.
        node = unwrap(node.argument);
        if (call(node) && !locatorMethods.test(name(unwrap(node.callee)))) return false;
        continue;
      }
      const callee = call(node) && unwrap(node.callee), method = member(callee) && name(callee);
      if (['locator', 'frameLocator', 'contentFrame'].includes(method)) return true;
      if (method && method.startsWith('getBy')) query = true;
      node = unwrap(callee ? callee.object : node.object);
    }
    if (query && (known || isPage(node))) return true;
    const entry = node?.type === 'Identifier' && find(node.name, scope);
    if (!entry?.value || seen.has(entry)) return false;
    return hasLocator(entry.value, entry.scope, seen.add(entry));
  }
  const isTarget = (node, scope) => isPage(unwrap(node)) || hasLocator(node, scope);

  // Returns the parts of an assertion such as expect(value).not.toBe(1).
  function verification(node, scope) {
    const callee = unwrap(node.callee);
    if (!member(callee)) return;
    let base = unwrap(callee.object), settled = false;
    while (member(base) && ['not', 'resolves', 'rejects'].includes(name(base))) {
      if (name(base) !== 'not') settled = true;
      base = unwrap(base.object);
    }
    if (!call(base)) return;
    let root = unwrap(base.callee), kind;
    if (member(root) && ['soft', 'poll'].includes(name(root))) { kind = name(root); root = unwrap(root.object); }
    const [id, allowed] = member(root) && name(root) === 'expect' ? [root.object, namespaces] : [root, expects];
    if (id?.type !== 'Identifier' || !allowed.has(id.name) || !find(id.name, scope)?.module) return;
    const matcher = name(callee);
    return { actual: base.arguments[0], soft: kind === 'soft', retries: kind === 'poll' || matcher === 'toPass',
      waits: kind === 'poll' || settled || asyncMatchers.has(matcher) };
  }

  const findings = { 'missing-await': [], 'no-assertion': [], 'one-shot-check': [], 'swallowed-assertion': [] };
  const caught = new Set(), discarded = new Set(), retried = new Set(), tests = [], cleanups = [];
  const logs = node => call(node) && member(node.callee) && node.callee.object.name === 'console';
  // Returns whether a returned expression is undefined. The methods of console return undefined.
  function isNothing(expression) {
    const node = unwrap(expression);
    if (!node || logs(node)) return true;
    if (node.type === 'UnaryExpression' && node.operator === 'void') return logs(unwrap(node.argument)) || isFixed(node.argument);
    return node.type === 'Identifier' && node.name === 'undefined';
  }
  // Returns 'nothing' or 'fixed' for the result of an error handler that does not use the failure.
  // Such a handler contains only calls of console methods and a return at the end.
  function resultOf(body) {
    const result = node => isNothing(node) ? 'nothing' : isFixed(node) ? 'fixed' : undefined;
    if (body.type !== 'BlockStatement') return result(body);
    const last = body.body.at(-1), end = last?.type === 'ReturnStatement' ? last : undefined;
    if (!body.body.every(item => item === end || (item.type === 'ExpressionStatement' && logs(item.expression)))) return;
    return result(end?.argument);
  }
  // Returns whether a function returns a value, without the functions inside it.
  function returnsValue(node) {
    if (node.type === 'ReturnStatement') return !isNothing(node.argument);
    return Object.values(node).flat().some(child => child?.type && !child.params && returnsValue(child));
  }
  // A return in a catch block can be the counterpart of another return that reports a success.
  const ignores = ({ body }, fn) => resultOf(body) === 'nothing' &&
    !(body.body.at(-1)?.type === 'ReturnStatement' && returnsValue(fn.body));
  function visit(node, outer, context) {
    if (!node?.type) return;
    const scope = enter(node, outer);
    if (node.params) context = { ignored: false, within: [...context.within, node] };
    if (node.type === 'ExpressionStatement') {
      const item = unwrap(node.expression), callee = call(item) && unwrap(item.callee);
      let value = item;
      while (value.type === 'AwaitExpression' || value.operator === 'void') value = unwrap(value.argument);
      discarded.add(value);
      if (callee && (verification(item, scope)?.waits || paths.get(item)?.join('.') === 'step' ||
          (member(callee) && asyncMethods.has(name(callee)) && isTarget(callee.object, scope)))) findings['missing-await'].push(item);
    }
    if (call(node)) {
      const callee = unwrap(node.callee), check = verification(node, scope);
      const handler = member(callee) && name(callee) === 'catch' && node.arguments[0];
      const result = handler && functionTypes.includes(handler.type) && resultOf(handler.body);
      // An assertion that passes has no value, so a fixed value shows a failure to the code that uses the result.
      if (result === 'nothing' || (result === 'fixed' && discarded.has(node))) caught.add(unwrap(callee.object));
      if (check) {
        if (!check.soft && (context.ignored || caught.has(node))) findings['swallowed-assertion'].push(node);
        if (check.retries) retried.add(functionOf(check.actual, scope)?.node);
        const value = unwrap(check.actual), read = value?.type === 'AwaitExpression' && unwrap(value.argument);
        const method = call(read) && unwrap(read.callee);
        if (!check.waits && member(method) && instantReads.has(name(method)) && isTarget(method.object, scope))
          findings['one-shot-check'].push({ loc: node.loc, within: context.within });
      }
      if (declared.has(node)) tests.push({ node, scope });
      if (paths.get(node)?.at(-1) === 'afterEach') cleanups.push({ node, scope });
    }
    if (node.type === 'TryStatement' && node.handler) {
      visit(node.block, scope, { ...context, ignored: ignores(node.handler, context.within.at(-1)) });
      visit(node.handler, scope, context);
      visit(node.finalizer, scope, context);
      return;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => visit(child, scope, context));
      else if (value?.type) visit(value, scope, context);
    }
  }

  // Returns whether the calls of an object belong to JavaScript or Playwright and so contain no assertion.
  function isFamiliar(expression, scope) {
    const node = unwrap(expression);
    if (literals.has(node.type)) return true;
    if (node.type === 'AwaitExpression') return isFamiliar(node.argument, scope);
    if (node.type === 'Identifier') {
      const entry = find(node.name, scope), value = unwrap(entry?.value);
      if (!entry) return standardObjects.has(node.name) || playwrightObjects.has(node.name);
      if (value && (literals.has(value.type) || hasLocator(value, entry.scope))) return true;
      // A page can also be an object of the project, which can contain assertions.
      return playwrightObjects.has(node.name) && value?.type !== 'NewExpression' && (!entry.module || direct(entry.module.source));
    }
    if (paths.has(node) || hasLocator(node, scope)) return true;
    if (member(node)) return playwrightObjects.has(name(node)) || isFamiliar(node.object, scope);
    if (!call(node) && node.type !== 'NewExpression') return false;
    const callee = unwrap(node.callee);
    if (member(callee)) return isFamiliar(callee.object, scope);
    return callee.type === 'Identifier' && !find(callee.name, scope) && standardObjects.has(callee.name);
  }
  // Returns whether the code can fail when the result is wrong. A call that cannot be examined counts,
  // because it can contain an assertion. The state collects whether the code operates the page.
  function proves(node, outer, state) {
    if (!node?.type) return false;
    const scope = enter(node, outer);
    if (node.type === 'ThrowStatement') return true;
    if ((call(node) || ['NewExpression', 'TaggedTemplateExpression'].includes(node.type)) && callProves(node, scope, state)) return true;
    return Object.values(node).some(value => Array.isArray(value) ? value.some(child => proves(child, scope, state))
      : proves(value, scope, state));
  }
  function follow({ node, scope }, state) {
    if (state.seen.has(node)) return false;
    state.seen.add(node);
    return proves(node, scope, state);
  }
  function callProves(node, scope, state) {
    const callee = unwrap(node.callee ?? node.tag), method = member(callee) && name(callee), path = paths.get(node);
    const passes = required => (node.arguments ?? []).some(arg => {
      const target = functionOf(arg, scope);
      // The visit of the arguments covers a function that is written there.
      if (target) return !functionTypes.includes(unwrap(arg).type) && follow(target, state);
      return required && (unwrap(arg).type === 'Identifier' || member(unwrap(arg)));
    });
    if (path) return !['step', 'info', 'setTimeout', 'slow'].includes(path[0]) || (path[0] === 'step' && passes(true));
    if (functionTypes.includes(callee.type)) return false;
    if (!member(callee)) {
      const target = functionOf(callee, scope);
      if (target) return follow(target, state) || passes(false);
      return !isFamiliar(node.type === 'TaggedTemplateExpression' ? callee : node, scope) || passes(false);
    }
    if (verification(node, scope) || proofs.has(method)) return true;
    if (operating.has(method) && isTarget(callee.object, scope)) state.operates = true;
    return !(isFamiliar(callee.object, scope) || hasLocator(node, scope)) || passes(iterators.has(method));
  }

  visit(program, undefined, { ignored: false, within: [] });
  findings['one-shot-check'] = findings['one-shot-check'].filter(item => !item.within.some(fn => retried.has(fn)));
  const cleanupProves = cleanups.some(({ node, scope }) => {
    const target = functionOf(node.arguments.at(-1), scope);
    return !target || follow(target, { seen: new Set() });
  });
  if (!cleanupProves) for (const { node, scope } of tests) {
    const state = { seen: new Set(), operates: false };
    if (!follow(functionOf(node.arguments.at(-1), scope) ?? { node: declared.get(node), scope }, state) && state.operates)
      findings['no-assertion'].push(node);
  }
  return Object.entries(findings).flatMap(([rule, nodes]) => nodes.map(({ loc }) =>
    ({ rule, line: loc.start.line, column: loc.start.column + 1 })));
}

// The two forms of decorators exclude each other. Only the older one allows them on parameters, and
// only the newer one allows them after export.
function parseSource(source, plugins) {
  const parseWith = (...decorators) =>
    parse(source, { sourceType: 'unambiguous', plugins: [...plugins, ...decorators], attachComment: false });
  try { return parseWith('decorators-legacy'); }
  catch (err) {
    try { return parseWith(['decorators', { version: '2023-11' }], 'decoratorAutoAccessors'); }
    catch { throw err; }
  }
}

// Playwright records the position of the name before the arguments. In a transformed file, it is the
// end of that name when the function is not called as a member.
function calledName(callee) {
  const node = unwrap(callee);
  if (member(node)) return node.property.loc.start;
  return node.type === 'Identifier' ? node.loc.start : node.loc.end;
}

// Tests in an imported file are not counted, so the absence of an assertion is not reported there.
function inspectSource(source, relativeFile, { config = false, layers = false, selected = false, imported = false } = {}) {
  const plugins = [];
  if (/\.[cm]?tsx?$/i.test(relativeFile)) plugins.push('typescript');
  if (!/\.[cm]?ts$/i.test(relativeFile)) plugins.push('jsx');
  const { program } = parseSource(source, plugins);
  const result = { playwright: false, testDirs: [], namedDirs: [], reportFiles: [], declarations: 0, findings: [], dynamic: false };
  if (layers) result.assertions = [];
  const callbacks = new Map(), imports = new Set(), paths = new Map(), declared = new Map();
  // The positions connect a finding with a recorded test and are not part of the output.
  result.tests = [];
  result.waits = [];
  const names = bindings(program.body, result, selected);
  if (config) {
    inspectConfig(names, result);
    reviewSettings(names, program.body, result);
    return result;
  }
  const { resolve } = names;
  const functions = new Map();
  for (const statement of program.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type === 'FunctionDeclaration') functions.set(node.id.name, node);
  }
  const isFunction = arg => functionTypes.includes(resolve(arg)?.type) || functions.has(resolve(arg)?.name);
  function inspectCall(node, tests) {
    const { callee, arguments: args, loc } = node;
    const report = (rule, extra) => result.findings.push({ rule, line: loc.start.line, column: loc.start.column + 1, ...extra });
    const method = member(callee) && name(callee);
    const first = resolve(args[0]);
    function option(key) {
      const options = resolve(args.at(-1));
      const prop = options?.properties?.findLast(p => name(p) === key);
      return resolve(prop?.value);
    }
    if (method === 'waitForTimeout') {
      const ms = first?.type === 'NumericLiteral' ? first.value : null;
      report('fixed-wait', Number.isFinite(ms) ? { ms } : {});
      const at = calledName(callee);
      result.waits.push({ line: loc.start.line, column: loc.start.column + 1, name: [at.line, at.column + 1] });
    }
    if ((method === 'waitForLoadState' && literal(first) === 'networkidle') ||
        (navigation.has(method) && literal(option('waitUntil')) === 'networkidle')) report('network-idle');
    if (action.has(method)) {
      const force = option('force');
      if (force?.type === 'BooleanLiteral' && force.value) report('forced-action');
    }
    const parts = testPath(callee, { ...names, tests });
    if (parts) paths.set(node, parts);
    // A step can also have the member skip, but it is not a test.
    if (!parts || parts[0] === 'step') return;
    const path = parts.join('.');
    const modifier = parts.at(-1);
    if (path === 'describe.configure' && literal(option('mode')) === 'serial') report('serial-suite');
    if (parts[0] === 'describe' && parts[1] === 'serial') report('serial-suite');
    if (modifier === 'only') report('focused-test');
    if (parts[0] === 'describe') {
      // The title of a suite is optional, and a suite has no conditional form.
      if (args.length && ['skip', 'fixme'].includes(modifier)) report('skipped-test');
      return;
    }
    if (args.length < 2) return;
    if (['skip', 'fixme', 'fail'].includes(modifier)) {
      // test.skip(condition, description) and fixture predicates are guards, not declarations.
      const body = args.at(-1);
      if (!functionTypes.includes(body.type) &&
          !(body.type === 'Identifier' && (literal(first) != null || first?.type === 'TemplateLiteral'))) return;
      if (modifier !== 'fail') report('skipped-test');
    }
    if (['', 'only', 'skip', 'fixme', 'fail', 'fail.only'].includes(path)) {
      result.declarations++;
      const fn = resolve(args.at(-1)), callback = fn?.type === 'Identifier' ? functions.get(fn.name) : fn;
      const at = calledName(callee), last = args[0].loc.start;
      result.tests.push({
        line: at.line, columns: [at.column + 1, last.line === at.line ? last.column : Infinity],
        ranges: [node, callback].filter(item => item === node || item?.params).map(item => [item.loc.start, item.loc.end]),
      });
      if (callback?.params && !imported && !['skip', 'fixme', 'fail'].includes(parts[0])) declared.set(node, callback);
      if (layers) return callback;
    }
  }
  function visit(node, tests, repeated = false) {
    if (!node?.type) return;
    if (node.type === 'BlockStatement' || node.type === 'ForOfStatement' || node.params) {
      tests = new Map(tests);
      for (const param of (node.params ?? []).flatMap(declaredNames)) tests.delete(param);
    }
    const imported = importedPath(node);
    if (imported) imports.add(imported);
    if (node.type === 'VariableDeclarator') registerAlias(node, { ...names, tests });
    if (call(node)) {
      const callback = inspectCall(node, tests);
      if (callback?.body) callbacks.set(callback, repeated || callbacks.get(callback) || false);
    }
    if (layers && (['ForOfStatement', 'ForInStatement', 'ForStatement'].includes(node.type) ||
        (call(node) && member(node.callee) && ['forEach', 'map'].includes(name(node.callee))))) repeated = true;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => visit(child, tests, repeated));
      else if (value?.type) visit(value, tests, repeated);
    }
  }
  const globalRunner = recognizeTests(program, names, isFunction);
  visit(program, names.tests);
  if (globalRunner && !result.declarations) {
    result.globalRunner = true;
    if (selected) result.otherRunner = true;
  }
  for (const [fn, repeated] of callbacks) collectAssertions(fn, repeated, names, relativeFile, result.assertions);
  result.findings.push(...inspectChecks(program, { imported: names.imported, paths, declared, selected }));
  result.findings.sort((a, b) => a.line - b.line || a.column - b.column);
  result.imports = [...imports];
  return result;
}

module.exports = { inspectSource, isLayerMatcher, isLayerSignal };
