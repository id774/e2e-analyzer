// inspect-source.cjs: Static inspection of Playwright source files.
//
// Description:
// Parses test, imported, and configuration files without evaluating them,
// recognizes tests, reports risky patterns, and collects the paths of imports
// and assertion evidence for the layer suggestions.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      Collect the paths that a source file imports, and recognize custom test
//      functions, other names of a test function, and more test runners.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const { parse } = require('@babel/parser');

const member = n => ['MemberExpression', 'OptionalMemberExpression'].includes(n?.type);
const call = n => ['CallExpression', 'OptionalCallExpression'].includes(n?.type);
const functionTypes = ['ArrowFunctionExpression', 'FunctionExpression'];
const action = new Set(['click', 'dblclick', 'tap', 'hover', 'fill', 'clear', 'check', 'uncheck',
  'setChecked', 'selectOption', 'selectText', 'dragTo', 'dragAndDrop']);
const runners = new Set(['vitest', '@jest/globals', 'mocha', 'node:test', 'bun:test',
  'ava', 'tap', 'tape', 'uvu', 'qunit', '@japa/runner']);
const testMembers = new Set(['only', 'skip', 'fixme', 'fail', 'describe']);
const navigation = new Set(['goto', 'reload', 'goBack', 'goForward', 'waitForURL', 'waitForNavigation', 'setContent']);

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
    if (local) imported.push({ original, local });
    if (local === 'test') tests.delete(local);
    if (local === 'expect') expects.delete(local);
    const direct = /^(?:@?playwright\/test|@playwright\/experimental-ct-[\w-]+)$/.test(source);
    const fixture = /^(?:\.|~\/|@\/|#)/.test(source) || /(?:^|\/)fixtures?(?:[./-]|$)/.test(source);
    if (!direct && !fixture) return;
    if (direct) result.playwright = true;
    if (original === '*' || original === 'default') namespaces.add(local);
    // A fixture can be exported under any name, so also accept one that is imported as test.
    if (original === 'test' || (original === 'default' && direct) ||
        (local === 'test' && (original !== '*' || direct))) {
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
        if (dir) result.testDirs.push(dir);
        else result.dynamic = true;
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
const matchers = new Set([...checks.keys(), ...domMatchers, 'other', 'toBeOK', 'toBe', 'toBeCloseTo',
  'toBeDefined', 'toBeUndefined', 'toBeFalsy', 'toBeTruthy', 'toBeNull', 'toBeNaN', 'toBeGreaterThan',
  'toBeGreaterThanOrEqual', 'toBeLessThan', 'toBeLessThanOrEqual', 'toBeInstanceOf', 'toContain',
  'toContainEqual', 'toEqual', 'toHaveLength', 'toHaveProperty', 'toMatch', 'toMatchObject',
  'toStrictEqual', 'toThrow', 'toThrowError', 'toPass', 'toMatchSnapshot']);
const topics = new Set(['total', 'count', 'status', 'quantity', 'discount', 'shipping', 'payment', 'order', 'cart']);
const signals = new Set([...topics, 'navigation', 'click', 'fill', 'select', 'uiAction', 'request',
  'dom', 'http', 'calculation', 'input', 'url', 'visual', 'visibility', 'negated', 'parameterized']);
const isLayerSignal = value => signals.has(value);
const isLayerMatcher = value => matchers.has(value);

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

function inspectSource(source, relativeFile, { config = false, layers = false, selected = false } = {}) {
  const plugins = [];
  if (/\.[cm]?tsx?$/i.test(relativeFile)) plugins.push('typescript');
  if (!/\.[cm]?ts$/i.test(relativeFile)) plugins.push('jsx');
  const { program } = parseSource(source, plugins);
  const result = { playwright: false, testDirs: [], reportFiles: [], declarations: 0, findings: [], dynamic: false };
  if (layers) result.assertions = [];
  const callbacks = new Map(), imports = new Set();
  const names = bindings(program.body, result, selected);
  if (config) {
    inspectConfig(names, result);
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
    }
    if ((method === 'waitForLoadState' && literal(first) === 'networkidle') ||
        (navigation.has(method) && literal(option('waitUntil')) === 'networkidle')) report('network-idle');
    if (action.has(method)) {
      const force = option('force');
      if (force?.type === 'BooleanLiteral' && force.value) report('forced-action');
    }
    const parts = testPath(callee, { ...names, tests });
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
      if (layers) {
        const fn = resolve(args.at(-1));
        return fn?.type === 'Identifier' ? functions.get(fn.name) : fn;
      }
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
  result.findings.sort((a, b) => a.line - b.line || a.column - b.column);
  result.imports = [...imports];
  return result;
}

module.exports = { inspectSource, isLayerMatcher, isLayerSignal };
