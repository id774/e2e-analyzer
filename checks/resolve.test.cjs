// resolve.test.cjs: Tests of the import resolution.
//
// Description:
// Verifies path aliases, package imports, and workspace packages through scans
// of temporary projects.
//
// Usage:
// npm run check
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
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
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scan } = require('../lib/project.cjs');

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const wait = 'export const pause = page => page.waitForTimeout(100);\n';
const reason = 'Could not follow a local import. Findings in imported files may be missing.';
const unread = 'Could not read all path settings. Imports through path aliases may be missing.';
const spec = (...paths) => ["import { test } from '@playwright/test';", ...paths.map(name => `import '${name}';`),
  "test('item', () => {});"].join('\n');

// Creates a project. Objects become JSON, and each file of the list helpers contains one fixed wait.
function project(t, files, helpers = []) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-resolve-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, contents) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  };
  write('playwright.config.ts', "export default {testDir: 'tests'}");
  for (const [name, contents] of Object.entries(files)) write(name, contents);
  for (const name of helpers) write(name, wait);
  return { root, write };
}

function expectScan(root, files, warnings = [], settings = []) {
  const data = scan(root);
  assert.deepEqual(data.findings.map(f => f.file), files);
  assert.deepEqual(data.warnings, [...warnings.map(file => ({ file, reason })), ...settings.map(file => ({ file, reason: unread }))]);
}

test('resolves paths and baseUrl from a tsconfig with comments and trailing commas', t => {
  const { root } = project(t, {
    'tsconfig.json': `{
      // Paths start at baseUrl.
      "compilerOptions": {
        "strict": true, "baseUrl": "./src", /* one directory */
        "paths": {
          "@app/*": ["missing/*", "app/*"],
          "@app/pages/*": ["pages/*"],
          "@app/pages/login": ["exact/login.ts"],
          "$lib": ["$&/index.ts", "library"],
        },
      },
    }`,
    'tests/a.spec.ts': spec('@app/cart', '@app/pages/menu', '@app/pages/login', '$lib', 'shared/steps', 'lodash'),
  }, ['src/app/cart.ts', 'src/app/pages/menu.ts', 'src/pages/menu.ts', 'src/pages/login.ts', 'src/exact/login.ts',
    'src/library/index.ts', 'src/shared/steps.ts']);
  expectScan(root, ['src/app/cart.ts', 'src/exact/login.ts', 'src/library/index.ts', 'src/pages/menu.ts', 'src/shared/steps.ts']);
});

test('uses inherited and referenced settings, and prefers the closest configuration', t => {
  const paths = (key, target) => ({ compilerOptions: { paths: { [key]: [target] } } });
  const { root, write } = project(t, {
    'tsconfig.json': paths('@x/*', './far/*'),
    'config/base.json': paths('@x/*', '../base/*'),
    'config/last.json': paths('@x/*', '../last/*'),
    'tests/tsconfig.json': { extends: '../config/base' },
    'tests/jsconfig.json': paths('@x/*', './ignored/*'),
    'tests/a.spec.ts': spec('@x/page'),
  }, ['far/page.ts', 'base/page.ts', 'last/page.ts', 'tests/own/page.ts', 'tests/ignored/page.ts']);
  expectScan(root, ['base/page.ts']);
  write('tests/tsconfig.json', { extends: ['../config/base.json', '../config/last.json', '@acme/tsconfig'] });
  expectScan(root, ['last/page.ts']);
  write('tests/tsconfig.json', { extends: '../config/base', ...paths('@x/*', './own/*') });
  expectScan(root, ['tests/own/page.ts']);
  // The own paths replace the inherited ones as a whole.
  write('tests/tsconfig.json', { extends: '../config/base', ...paths('@y/*', './own/*') });
  expectScan(root, []);
  write('tests/tsconfig.json', { files: [], references: [{ path: '../config/last.json' }, { path: '..' }] });
  expectScan(root, ['last/page.ts']);
  write('tests/tsconfig.json', { files: [], references: [{ path: '..' }] });
  expectScan(root, ['far/page.ts']);
  // An invalid file is treated like a missing one, but it is reported.
  write('tests/tsconfig.json', '{');
  expectScan(root, ['tests/ignored/page.ts'], [], ['tests/tsconfig.json']);
});

test('reports settings that inherit from a file that cannot be read', t => {
  const { root, write } = project(t, {
    'tests/a.spec.ts': spec('@x/page'), 'tests/b.spec.ts': spec('pages/login'), 'tests/deep/c.spec.ts': spec('pages/menu'),
  }, ['x/page.ts']);
  const paths = { compilerOptions: { paths: { '@x/*': ['./x/*'] } } };
  for (const parent of ['../outside.json', './missing', './.generated/tsconfig.json', './middle.json']) {
    write('.generated/tsconfig.json', {});
    write('middle.json', { extends: './missing.json' });
    write('tsconfig.json', { extends: parent });
    expectScan(root, [], [], ['tsconfig.json']);
    // Own paths replace the inherited ones, so nothing is missing.
    write('tsconfig.json', { extends: parent, ...paths });
    expectScan(root, ['x/page.ts']);
  }
  write('middle.json', paths);
  write('tsconfig.json', { extends: ['./missing.json', './middle.json'] });
  expectScan(root, ['x/page.ts']);
  write('tsconfig.json', { extends: '@acme/tsconfig' });
  expectScan(root, []);
});

test('replaces every * in a target', t => {
  const { root } = project(t, {
    'packages/ui/package.json': { name: '@acme/ui', peerDependencies: { '@playwright/test': '1' },
      exports: { './*': './src/*/*.ts' } },
    'tests/a.spec.ts': spec('@acme/ui/login'),
  }, ['packages/ui/src/login/login.ts']);
  expectScan(root, ['packages/ui/src/login/login.ts']);
});

test('ends when settings extend or reference each other', t => {
  const { root } = project(t, {
    'tsconfig.json': { extends: './other.json', references: [{ path: './other.json' }, { path: '.' }] },
    'other.json': { extends: ['./tsconfig.json', './other.json'], references: [{ path: '.' }],
      compilerOptions: { paths: { '@x/*': ['./x/*'] } } },
    'tests/a.spec.ts': spec('@x/page'),
  }, ['x/page.ts']);
  expectScan(root, ['x/page.ts']);
});

test('resolves the imports field of the closest package.json', t => {
  const { root } = project(t, {
    'package.json': { imports: { '#far': './far.ts', '#exact': './far.ts' } },
    'tests/package.json': { imports: { '#exact': './exact.js', '#pages/*': './pages/*.ts', '#package': 'lodash',
      '#either': { types: './either.d.ts', node: { import: './missing.js' }, default: ['./either.js'] } } },
    'tests/either.d.ts': '',
    'tests/a.spec.ts': spec('#exact', '#pages/login', '#either', '#package'),
    'tests/b.spec.ts': spec('#far'),
  }, ['far.ts', 'tests/exact.ts', 'tests/pages/login.ts', 'tests/either.ts']);
  expectScan(root, ['tests/either.ts', 'tests/exact.ts', 'tests/pages/login.ts'], ['tests/b.spec.ts']);
});

test('follows workspace packages that provide test helpers', t => {
  const helper = { peerDependencies: { '@playwright/test': '*' } };
  const { root } = project(t, {
    'packages/a/package.json': { ...helper, name: '@acme/kit', exports: { '.': './src/index.ts',
      './*': { types: './dist/*.d.ts', default: './src/*.ts' }, './pages/*': './src/pages/*.ts' } },
    'packages/b/package.json': { ...helper, name: '@acme/kit', exports: './wrong.ts' },
    'packages/plain/package.json': { ...helper, name: 'plain', main: 'lib/main.js' },
    'packages/index/package.json': { ...helper, name: 'index' },
    'tests/a.spec.ts': spec('@acme/kit', '@acme/kit/steps', '@acme/kit/pages/login', 'plain', 'plain/extra', 'index'),
  }, ['packages/a/src/index.ts', 'packages/a/src/steps.ts', 'packages/a/src/pages/login.ts', 'packages/b/wrong.ts',
    'packages/plain/lib/main.ts', 'packages/plain/extra.ts', 'packages/index/index.ts']);
  expectScan(root, ['packages/a/src/index.ts', 'packages/a/src/pages/login.ts', 'packages/a/src/steps.ts',
    'packages/index/index.ts', 'packages/plain/extra.ts', 'packages/plain/lib/main.ts']);
});

test('ignores application packages, build output, npm packages, and built-in modules', t => {
  const { root } = project(t, {
    'packages/app/package.json': { name: '@acme/app', main: './index.ts' },
    'packages/built/package.json': { name: '@acme/built', main: './dist/index.js', devDependencies: { '@playwright/test': '1' } },
    'packages/closed/package.json': { name: '@acme/closed', exports: { '.': './index.ts' }, devDependencies: { '@playwright/test': '1' } },
    'tsconfig.json': { compilerOptions: { baseUrl: '.', paths: { 'vendored/*': ['node_modules/vendored/*'], '*': ['types/*'] } } },
    'tests/a.spec.ts': spec('@acme/app', '@acme/built', '@acme/closed/internal', 'lodash', '@scope/package/deep', 'fs',
      'node:path', 'vendored/x'),
  }, ['packages/app/index.ts', 'packages/built/dist/index.ts', 'packages/closed/internal.ts', 'node_modules/vendored/x.ts', 'fs.ts']);
  expectScan(root, []);
});

test('one scope warning covers all aliases of a file that cannot be resolved', t => {
  const { root, write } = project(t, {
    'package.json': { imports: { '#known': './known.ts' } },
    'tsconfig.json': { compilerOptions: { paths: { 'pages/*': ['./pages/*'] } } },
    'tests/a.spec.ts': spec('@/nothing', '#nothing', 'pages/nothing'),
  });
  expectScan(root, [], ['tests/a.spec.ts']);
  for (const name of ['@/nothing', '~/nothing', '#nothing', '#known', 'pages/nothing']) {
    write('tests/a.spec.ts', spec(name));
    expectScan(root, [], ['tests/a.spec.ts']);
  }
});

test('removes a query before it resolves an import', t => {
  const { root } = project(t, {
    'tests/icon.svg': '', 'tests/a.spec.ts': spec('./icon.svg?react', './helper?raw'),
  }, ['tests/helper.ts']);
  expectScan(root, ['tests/helper.ts']);
});

test('a new test that uses a known alias does not fail a job with a baseline', t => {
  const { root, write } = project(t, {
    'tsconfig.json': { compilerOptions: { paths: { '@/*': ['./src/*'] } } },
    'tests/a.spec.ts': spec('@/page'),
  }, ['src/page.ts']);
  const run = (...args) => spawnSync(process.execPath, [cli, '--baseline', 'baseline.json', ...args], { cwd: root, encoding: 'utf8' });
  const created = run('--update-baseline');
  assert.equal(created.status, 0, created.stderr);
  write('tests/b.spec.ts', spec('@/page'));
  const result = run('--fail-on', 'warning', '--json');
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual([data.files, data.importedFiles, data.warnings], [2, 1, []]);
});

test('never reads the target of an alias outside of the scanned files', t => {
  const { root } = project(t, {
    'app/playwright.config.ts': "export default {testDir: 'tests'}",
    'app/tsconfig.json': { extends: '../outside.json', compilerOptions: { paths: { '@x/*': ['../*', './dist/*', './linked/*', './links/*'] } } },
    'outside.json': { compilerOptions: { baseUrl: './app/real' } },
    'app/tests/a.spec.ts': spec('@x/page'),
    'app/tests/b.spec.ts': spec('only-with-outside-settings'),
  }, ['page.ts', 'app/dist/page.ts', 'app/real/page.ts', 'app/real/only-with-outside-settings.ts']);
  fs.symlinkSync(path.join(root, 'app/real'), path.join(root, 'app/linked'));
  fs.mkdirSync(path.join(root, 'app/links'));
  fs.symlinkSync(path.join(root, 'app/real/page.ts'), path.join(root, 'app/links/page.ts'));
  const data = scan(path.join(root, 'app'));
  assert.equal(data.importedFiles, 0);
  expectScan(path.join(root, 'app'), [], ['tests/a.spec.ts']);
});
