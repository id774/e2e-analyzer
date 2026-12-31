// project.test.cjs: Tests of the project scan.
//
// Description:
// Verifies file selection, imported files, report discovery, exit codes, and
// safety limits.
//
// Usage:
// npm run check
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Verify that every directory of a named testDir is examined, except for
//      node_modules.
// v1.1 2026-12-29
//      Verify imported files, custom test functions, and the exit code for a
//      missing parser. Verify the configuration of component tests.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const pkg = require('../package.json');
const { scan } = require('../lib/project.cjs');
const command = Object.keys(pkg.bin)[0];
const cli = path.resolve(__dirname, '..', pkg.bin[command]);
const spec = "import { test } from '@playwright/test';\ntest('item', async ({page}) => page.waitForTimeout(500));";
const report = JSON.stringify({ suites: [{ specs: [{ file: 'a.spec.ts', line: 8, tests: [
  { status: 'unexpected', results: [{status: 'failed', duration: 31, error: {message: 'PRIVATE'}}] }
] }] }], stats: {duration: 52} });

function project(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-scan-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const file = name => path.join(root, name);
  function write(name, contents) {
    fs.mkdirSync(path.dirname(file(name)), {recursive: true});
    fs.writeFileSync(file(name), contents);
  }
  function run(...args) {
    return spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8'});
  }
  return { root, file, write, run };
}

test('respects local testDir, ignores other runners, symlinks and node_modules', t => {
  const {root, write, file, run} = project(t);
  write('playwright.config.ts', "require('fs').writeFileSync('ran',''); export default {testDir:'e2e'}");
  write('e2e/a.spec.ts', spec);
  write('e2e/unit.test.ts', "import {test} from 'vitest'; test('unit', ()=>{})");
  for (const dir of ['unit','e2e/node_modules','e2e/build/node_modules']) write(dir+'/b.spec.ts', spec);
  fs.symlinkSync(file('unit'), file('e2e/link'));
  fs.symlinkSync(file('unit/b.spec.ts'), file('e2e/b.spec.ts'));
  const before = fs.readdirSync(root);
  const result = run('--json');
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.files, 1);
  assert.equal(data.declarations, 1);
  assert.equal(data.findings[0].file, 'e2e/a.spec.ts');
  assert.deepEqual(fs.readdirSync(root), before);
});

test('handles auto-detection, disambiguation and explicit report selection', t => {
  const {root, write, run} = project(t);
  write('playwright.config.js', "module.exports = {reporter:[['json', {outputFile:'ci/run.json'}]]}");
  write('a.spec.ts', spec);
  write('ci/run.json', report);
  assert.equal(scan(root).report, 'ci/run.json');
  assert.equal(run('--fail-on', 'error').status, 1);
  assert.equal(run('--fail-on', 'error', '--no-report').status, 0);
  assert.equal(run('--fail-on', 'warning', '--no-report').status, 1);
  write('results.json', report);
  const data = scan(root);
  assert.equal(data.runtime, null);
  assert.match(data.warnings[0].reason, /Multiple/);
  const result = run('--json', '--input', 'results.json');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).runtime.failed, 1);
  assert.doesNotMatch(result.stdout, /PRIVATE/);
});

test('scans the config directory for a project that does not set testDir', t => {
  const {write, run} = project(t);
  write('playwright.config.ts', "export default {projects:[{name:'desktop'},{name:'mobile',testDir:'mobile'}]}");
  write('mobile/a.spec.ts', spec);
  write('e2e/b.spec.ts', spec.replace("test('item'", "test.only('item'"));
  const result = run('--json', '--no-report', '--fail-on', 'error');
  assert.equal(result.status, 1, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.files, 2);
  assert.equal(data.findings.find(f => f.rule === 'focused-test').file, 'e2e/b.spec.ts');
});

test('reads the configuration of component tests', t => {
  for (const name of ['playwright-ct.config.ts', 'playwright-ct.ci.config.js']) {
    const {write, run} = project(t);
    write(name, "export default {testDir:'src', retries: 5}");
    write('src/a.spec.ts', "import { check } from './check'; check.only('item', () => {});");
    write('src/check.ts', "import { test } from '@playwright/experimental-ct-react'; export const check = test.extend({});");
    const result = run('--json', '--fail-on', 'error');
    assert.equal(result.status, 1, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.deepEqual(data.configs, [name]);
    assert.deepEqual(data.findings.map(f => [f.file, f.rule]), [['src/a.spec.ts', 'focused-test']]);
    assert.equal(data.settings.find(s => s.setting === 'retries').state, 'review');
  }
});

test('report-only diagnosis, invalid reports, and usage errors have distinct outcomes', t => {
  const {write, run} = project(t);
  assert.equal(run().status, 2);
  write('broken.json','{}');
  write('run.json', report);
  for (const args of [['--input','broken.json'], ['--input','run.json','--no-report'], ['--fail-on','info'], ['--oops']])
    assert.equal(run(...args).status, 2);
  assert.match(run('--input','run.json').stdout, /1 unexpected/);
  write('broken.spec.ts', '@');
  write('playwright.config.ts', 'export default {}');
  write('ok.spec.ts', spec.replace("test('item'", "test.only('item'"));
  const result = run('--json', '--fail-on', 'error');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).warnings[0].file, 'broken.spec.ts');
});

test('escapes HTML and refuses outputs through links before creating directories', t => {
  const {write, file, run} = project(t);
  write('<script>.spec.ts', spec);
  assert.equal(run('--out','reports').status, 0);
  const html = fs.readFileSync(file('reports/'+command+'.html'), 'utf8');
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  fs.symlinkSync(file('reports'), file('link'));
  assert.equal(run('--out','link/deep').status, 2);
  assert.ok(!fs.existsSync(file('reports/deep')));
  fs.mkdirSync(file('blocked'));
  fs.symlinkSync(file('<script>.spec.ts'), file('blocked/'+command+'.html'));
  assert.equal(run('--out','blocked').status, 2);
  assert.equal(fs.readFileSync(file('<script>.spec.ts'),'utf8'), spec);
  assert.ok(!fs.existsSync(file('blocked/'+command+'.json')));
});

test('a missing parser ends every command with exit code 2 and one instruction', t => {
  const {file} = project(t);
  const source = path.resolve(__dirname, '..');
  for (const name of ['bin', 'lib', 'package.json']) fs.cpSync(path.join(source, name), file(name), {recursive: true});
  // Without NODE_PATH, only the directories above the copy could provide the parser.
  const {NODE_PATH, ...env} = process.env;
  for (const args of [['--fail-on', 'error'], ['--help']]) {
    const result = spawnSync(process.execPath, [file(pkg.bin[command]), ...args], {cwd: file('.'), env, encoding: 'utf8'});
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr,
      'E2E Audit: @babel/parser is not installed. Run npm ci --omit=dev in the directory of E2E Audit.\n');
  }
  // Any other missing module is a defect and keeps its own error.
  fs.rmSync(file('lib/project.cjs'));
  const broken = spawnSync(process.execPath, [file(pkg.bin[command])], {cwd: file('.'), env, encoding: 'utf8'});
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /Cannot find module '\.\/project\.cjs'/);
});

const importing = (...lines) => ["import { test } from '@playwright/test';", ...lines, "test('item', () => {});"].join('\n');
const wait = 'export const pause = page => page.waitForTimeout(100);\n';
const unfollowed = 'Could not follow a local import. Findings in imported files may be missing.';
const unparseable = 'Skipped unreadable, oversized (>2 MiB) or unparseable imported file.';

test('findings in an imported page object count like findings in a test', t => {
  const {write, run} = project(t);
  write('tests/a.spec.ts', importing("import { login } from '../pages/login';"));
  write('pages/login.ts', `export async function login(page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.click('button', { force: true });
  await page.waitForTimeout(100);
}
test('declared in a helper', () => {});`);
  const result = run('--json', '--fail-on', 'warning');
  assert.equal(result.status, 1, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.findings.map(f => [f.file, f.rule, f.line, f.severity]), [
    ['pages/login.ts', 'network-idle', 2, 'warning'],
    ['pages/login.ts', 'forced-action', 3, 'warning'],
    ['pages/login.ts', 'fixed-wait', 4, 'warning'],
  ]);
  assert.deepEqual([data.files, data.importedFiles, data.declarations, data.totals.warning], [1, 1, 1, 3]);
  assert.match(run().stdout, /\n1 test file · 1 imported file · 1 static test declaration · 0 configs\n/);
  write('tests/a.spec.ts', importing());
  assert.equal(JSON.parse(run('--json').stdout).importedFiles, 0);
  assert.match(run().stdout, /\n1 test file · 1 static test declaration · 0 configs\n/);
});

test('resolves every supported form of a local import and examines each file once', t => {
  const {root, write} = project(t);
  write('tests/a.spec.ts', importing("import a from '../lib/a.js';", "import steps from '../steps';",
    "export * from '../lib/exported';", "const page = require('../lib/login.page');", "import('../lib/dynamic.mjs');"));
  write('tests/b.spec.ts', importing("import a from '../lib/a';", "import './a.spec';"));
  write('lib/a.ts', "import './b';\n" + wait);
  write('lib/b.ts', "import './a';\n" + wait);
  for (const file of ['steps/index.ts', 'lib/exported.tsx', 'lib/login.page.js', 'lib/dynamic.mts']) write(file, wait);
  // A file with the extension takes precedence over a directory of the same name.
  write('steps/index.js', wait);
  write('lib/exported/index.ts', wait);
  const data = scan(root);
  assert.deepEqual(data.warnings, []);
  assert.deepEqual([data.files, data.importedFiles], [2, 6]);
  assert.deepEqual(data.findings.map(f => f.file),
    ['lib/a.ts', 'lib/b.ts', 'lib/dynamic.mts', 'lib/exported.tsx', 'lib/login.page.js', 'steps/index.ts']);
});

test('ignores type-only imports, files without code, packages and imports of the configuration', t => {
  const {root, write} = project(t);
  write('playwright.config.ts', "import '@/setup'; import './helper'; export default {testDir: 'tests'}");
  write('helper.ts', wait);
  write('tests/a.spec.ts', importing("import type { A } from './missing';", "import { type B } from './missing';",
    "export type { C } from './missing';", "import data from './data.json';", "const same = require('./data');",
    "import './style.css';", "import { D } from './types';", "import { E } from './types.js';",
    "import fs from 'node:fs';", "import _ from 'lodash';", "import x from '@scope/package';", "require(name);"));
  for (const file of ['data.json', 'style.css', 'types.d.ts']) write('tests/' + file, '');
  const data = scan(root);
  assert.deepEqual(data.warnings, []);
  assert.deepEqual(data.findings, []);
  assert.equal(data.importedFiles, 0);
});

test('one scope warning covers all imports of a file that cannot be followed', t => {
  const {root, file, write} = project(t);
  const paths = ['@/pages/x', '../dist/x', '../../outside', './missing', './link', './linked/x'];
  write('app/tests/a.spec.ts', importing(...paths.map(name => `import '${name}';`)));
  for (const name of ['app/dist/x.ts', 'outside.ts', 'app/real/x.ts']) write(name, wait);
  fs.symlinkSync(file('app/real/x.ts'), file('app/tests/link.ts'));
  fs.symlinkSync(file('app/real'), file('app/tests/linked'));
  const data = scan(path.join(root, 'app'));
  assert.deepEqual(data.warnings, [{ file: 'tests/a.spec.ts', reason: unfollowed }]);
  assert.deepEqual([data.findings, data.importedFiles], [[], 0]);
  for (const name of [...paths, '~/x', '#x']) {
    write('app/tests/a.spec.ts', importing(`import '${name}';`));
    assert.equal(scan(path.join(root, 'app')).warnings.length, 1, name);
  }
});

test('an imported file that cannot be examined produces its own warning', t => {
  const {root, write} = project(t);
  write('a.spec.ts', importing("import './broken';", "import './large';", "import './valid';"));
  write('b.spec.ts', importing("import './broken';"));
  write('broken.ts', '@');
  write('large.ts', ' '.repeat(2 * 1024 * 1024 + 1));
  write('valid.ts', wait);
  const data = scan(root);
  assert.deepEqual(data.warnings, ['broken.ts', 'large.ts'].map(file => ({ file, reason: unparseable })));
  assert.deepEqual(data.findings.map(f => f.file), ['valid.ts']);
  assert.equal(data.importedFiles, 1);
});

const unrecognized = 'Could not recognize a test in this file. Tests that it defines in another way are not counted.';
const selecting = "export default {testDir: 'tests'}";
const summary = data => [data.files, data.importedFiles, data.declarations, data.findings.map(f => f.rule), data.warnings];

test('counts tests of custom and packaged test functions in the selected directory', t => {
  const {root, write, run} = project(t);
  write('playwright.config.ts', selecting);
  write('tests/fixtures/user.ts', "import { test as base } from '@playwright/test'; export const loggedInTest = base.extend({});");
  write('tests/a.spec.ts', `import { loggedInTest } from './fixtures/user';
loggedInTest.only('pays', async ({ page }) => { await page.waitForTimeout(5000); });
loggedInTest.skip('returns', () => {});
loggedInTest.describe('cart', () => { for (const n of [1, 2]) loggedInTest(\`adds \${n}\`, () => {}); });`);
  write('tests/b.spec.ts', "import { test } from '@acme/e2e-kit'; test('a', async () => {});");
  write('tests/c.spec.ts', "import suite from '@acme/e2e-kit'; suite('b', async () => {});");
  write('tests/d.spec.js', "const { test } = require('@acme/e2e-kit'); test('c', async () => {});");
  assert.deepEqual(summary(scan(root)), [4, 1, 6, ['focused-test', 'fixed-wait', 'skipped-test'], []]);
  assert.equal(run('--fail-on', 'error').status, 1);
});

test('leaves out other test runners and helper calls in the selected directory without a warning', t => {
  const {root, write} = project(t);
  write('playwright.config.ts', selecting);
  write('tests/a.spec.ts', "import { test } from '@playwright/test'; import { withRetry } from './retry';\n" +
    "test('a', async () => { await withRetry('b', async () => {}); });");
  write('tests/retry.ts', 'export const withRetry = (name, fn) => fn();');
  write('tests/ava.spec.ts', "import ava from 'ava'; const test = ava; test.only('a', t => {});");
  for (const name of ['tap', 'uvu']) write(`tests/${name}.spec.ts`, `import { test } from '${name}'; test.only('a', () => {});`);
  write('tests/unit.spec.ts', "import { add } from '../src/add'; describe('a', () => { it('b', () => { add(); }); });");
  write('tests/mixed.spec.ts', "import { check } from './retry'; import { vi } from 'vitest'; check.only('a', () => {});");
  write('tests/empty.spec.ts', '// Nothing here yet.\n');
  assert.deepEqual(summary(scan(root)), [1, 1, 1, [], []]);
});

test('warns about a selected file without a recognized test and follows its imports', t => {
  const {root, write} = project(t);
  write('playwright.config.ts', selecting);
  write('tests/a.spec.ts', "import { makeTests } from './make'; makeTests({ name: 'a' });");
  write('tests/b.spec.ts', importing("import './a.spec';"));
  write('tests/make.ts', "import { test } from '@playwright/test';\n" +
    "export const makeTests = ({ name }) => test(name, async ({ page }) => { await page.waitForTimeout(100); });");
  const data = scan(root);
  assert.deepEqual(summary(data), [1, 2, 1, ['fixed-wait'], [{ file: 'tests/a.spec.ts', reason: unrecognized }]]);
  assert.equal(data.findings[0].file, 'tests/make.ts');
});

test('does not recognize custom test functions in helpers and outside of the selected directory', t => {
  const {root, write} = project(t);
  const custom = "import { check } from 'kit'; check.only('a', () => {});";
  write('package.json', '{"devDependencies": {"@playwright/test": "1"}}');
  write('app/playwright.config.ts', selecting);
  write('app/tests/a.spec.ts', importing("import './helper';"));
  write('app/tests/helper.ts', custom);
  write('app/other/b.spec.ts', custom);
  write('elsewhere/c.spec.ts', custom);
  assert.deepEqual(summary(scan(root)), [1, 1, 1, [], []]);
});

test('warns about unrecognized files of a project without a configuration', t => {
  const {root, write, run} = project(t);
  write('package.json', '{"devDependencies": {"@playwright/test": "1"}}');
  write('tests/a.spec.ts', "import { check } from './kit'; check.only('a', () => {});");
  write('tests/b.spec.ts', spec);
  write('tests/unit.spec.ts', "import { add } from '../src/add'; describe('a', () => { it('b', () => { add(); }); });");
  write('tests/vitest.spec.ts', "import { it } from 'vitest'; import './kit'; it('b', () => {});");
  write('tests/kit.ts', "export { test as check } from '@playwright/test';");
  assert.deepEqual(summary(scan(root)), [1, 1, 1, ['fixed-wait'], [{ file: 'tests/a.spec.ts', reason: unrecognized }]]);
  assert.match(run().stdout, /Could not recognize a test/);
});

test('reports a project whose tests are all unrecognized instead of failing', t => {
  const {root, write, run} = project(t);
  write('playwright.config.ts', selecting);
  write('tests/a.spec.ts', "import { makeTests } from './make'; makeTests({});");
  write('tests/make.ts', importing('export const makeTests = () => page.waitForTimeout(1);'));
  assert.deepEqual(summary(scan(root)), [0, 1, 0, ['fixed-wait'], [{ file: 'tests/a.spec.ts', reason: unrecognized }]]);
  assert.equal(run().status, 0);
  assert.equal(run('--fail-on', 'warning').status, 1);
});

test('examines every directory of a named testDir except node_modules', t => {
  const {root, file, write, run} = project(t);
  const names = ['.hidden', 'a-snapshots', 'artifacts', 'build', 'coverage', 'dist', 'out', 'sub', 'target', 'test-results', 'vendor'];
  for (const name of [...names, 'node_modules']) write('e2e/' + name + '/a.spec.ts', spec);
  write('build/e2e/b.spec.ts', spec);
  const files = () => scan(root).findings.map(f => f.file);
  const all = names.map(name => 'e2e/' + name + '/a.spec.ts').sort();
  write('playwright.config.ts', "export default { testDir: 'e2e' }");
  assert.deepEqual(files(), all);
  assert.deepEqual(scan(root).warnings, []);
  // A generated directory can also be the testDir itself.
  write('playwright.config.ts', "export default { projects: [{ testDir: 'e2e' }, { testDir: 'build/e2e' }, { testDir: 'e2e/build' }] }");
  assert.deepEqual(files(), ['build/e2e/b.spec.ts', ...all]);
  assert.deepEqual(scan(root).warnings, []);
  // Without a named testDir, the ordinary rules apply.
  for (const config of ['{}', "{ projects: [{ name: 'a' }] }"]) {
    write('playwright.config.ts', 'export default ' + config);
    assert.deepEqual(files(), ['e2e/sub/a.spec.ts'], config);
  }
  // A helper in such a directory is followed, and a focused test there reaches the threshold.
  write('playwright.config.ts', "export default { testDir: 'e2e' }");
  write('e2e/vendor/a.spec.ts', importing("import '../build/helper';", "test.only('a', () => {});"));
  write('e2e/build/helper.ts', wait);
  assert.ok(files().includes('e2e/build/helper.ts'));
  assert.deepEqual(scan(root).warnings, []);
  assert.equal(run('--fail-on', 'error').status, 1);
  assert.ok(fs.existsSync(file('e2e/node_modules/a.spec.ts')));
});

test('warns about a testDir that the scan does not reach', t => {
  const {root, file, write} = project(t);
  const reason = 'Could not scan a testDir. It is missing, excluded, or behind a symbolic link.';
  write('e2e/a.spec.ts', spec);
  write('node_modules/e2e/b.spec.ts', spec);
  write('real/c.spec.ts', spec);
  fs.symlinkSync(file('real'), file('linked'));
  for (const dir of ['node_modules/e2e', 'missing', 'linked', 'e2e/a.spec.ts']) {
    write('playwright.config.ts', `export default { projects: [{ testDir: 'e2e' }, { testDir: '${dir}' }] }`);
    assert.deepEqual(scan(root).warnings, [{ file: 'playwright.config.ts', reason }], dir);
  }
  write('playwright.config.ts', "export default { testDir: 'e2e' }");
  assert.deepEqual(scan(root).warnings, []);
});
