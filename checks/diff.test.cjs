// diff.test.cjs: Tests of the findings on changed lines and of the annotations.
//
// Description:
// Verifies how a unified diff is read, which findings are selected and annotated,
// and which options are refused.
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

const cli = path.resolve(__dirname, '../bin/e2e-analyzer.cjs');
const wait = '  await page.waitForTimeout(100);\n';
const spec = body => "import { test, expect } from '@playwright/test';\ntest('item', async ({ page }) => {\n" + body + '});\n';
const unreadable = 'Cannot read the diff. Create it with git diff --relative and the prefixes a/ and b/.';
const mismatch = 'The diff does not match the scanned directory. Create it there with git diff --relative.';

function project(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pw-diff-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, contents) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), contents);
  };
  const env = { ...process.env };
  delete env.GITHUB_WORKSPACE;
  const run = (args, options) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env, ...options });
  // Returns the paths and lines of the findings on the lines that the diff adds.
  const selected = (diff, ...args) => {
    write('changes.diff', diff);
    const result = run(['--json', '--diff', 'changes.diff', ...args]);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).diff;
  };
  const fail = (args, message, options) => {
    const { status, stdout, stderr } = run(args, options);
    assert.deepEqual([status, stdout, stderr], [2, '', 'E2E Analyzer: ' + message + '\n']);
  };
  return { root, file, write, run, env, selected, fail };
}
const commands = stdout => stdout.split('\n').filter(line => line.startsWith('::'));
const places = diff => diff.findings.map(item => item.file + ':' + item.line);

test('T26 selects only the findings on added lines and keeps the exit code', t => {
  const { write, run, file } = project(t);
  write('a.spec.ts', spec(wait + wait + wait));
  write('changes.diff', `diff --git a/a.spec.ts b/a.spec.ts
index 1..2 100644
--- a/a.spec.ts
+++ b/a.spec.ts
@@ -2,2 +2,3 @@ context
 test('item', async ({ page }) => {
 ${wait}+${wait}@@ -9 +10 @@
-old
+new
\\ No newline at end of file
`);
  const { diff, findings, totals } = JSON.parse(run(['--json', '--diff', 'changes.diff']).stdout);
  assert.deepEqual(diff, { file: 'changes.diff', files: 1, findings: findings.filter(item => item.line === 4), totals: { error: 0, warning: 1, info: 0 } });
  assert.deepEqual(totals, { error: 0, warning: 3, info: 0 });
  for (const level of ['none', 'error', 'warning']) assert.equal(run(['--diff', 'changes.diff', '--fail-on', level]).status, run(['--fail-on', level]).status);

  const text = run(['--diff', 'changes.diff', '--out', 'out', '--baseline', 'base.json', '--update-baseline']).stdout;
  assert.match(text, /\n\nFindings on changed lines · changes\.diff\n0 errors · 1 warning · 0 notes\n {2}a\.spec\.ts:4:9 {2}fixed-wait {2}\S/);
  assert.ok(text.indexOf('Baseline · ') < text.indexOf('Findings on changed lines'), text);
  assert.match(fs.readFileSync(file('out/e2e-analyzer.html'), 'utf8'), /<h2>Findings on changed lines · changes\.diff<\/h2>/);
});

test('the terminal shows five findings on changed lines, and the HTML page shows all of them', t => {
  const { write, run, file } = project(t);
  write('a.spec.ts', spec(wait.repeat(7)));
  write('changes.diff', '--- a/a.spec.ts\n+++ b/a.spec.ts\n@@ -2,0 +3,7 @@\n' + ('+' + wait).repeat(7));
  const text = run(['--diff', 'changes.diff', '--out', 'out']).stdout;
  const section = text.slice(text.indexOf('Findings on changed lines'));
  assert.equal(section.match(/^ {2}a\.spec\.ts:\d+:9 {2}fixed-wait/gm).length, 5);
  assert.match(section, / {2}\+2 more\. Use --json or --out for all findings\./);
  const page = fs.readFileSync(file('out/e2e-analyzer.html'), 'utf8');
  const start = page.indexOf('Findings on changed lines');
  assert.equal(page.slice(start, page.indexOf('</table>', start)).match(/a\.spec\.ts:\d+:9/g).length, 7);
});

test('T27 reads the paths and the lines of a diff that Git writes', t => {
  const { root, write, run, file, selected } = project(t);
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=Example', '-c', 'user.email=user@example.com', '-c', 'core.quotePath=true',
      '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git('init', '-q');
  const names = ['with space.spec.ts', 'ログイン.spec.ts', 'plain.spec.ts', 'deleted.spec.ts', 'moved.spec.ts'];
  for (const name of names) write(name, spec(wait));
  write('data.bin', Buffer.from([0, 1, 2]));
  git('add', '.');
  git('commit', '-qm', 'Example');
  for (const name of names.slice(0, 2)) write(name, spec(wait + wait));
  write('plain.spec.ts', '++ b/deleted.spec.ts\n'.replace(/^/, '/*\n') + '-- a/x\n*/\n' + spec(wait).replace('100', '200'));
  fs.rmSync(file('deleted.spec.ts'));
  fs.renameSync(file('moved.spec.ts'), file('renamed.spec.ts'));
  write('data.bin', Buffer.from([0, 1, 3]));
  write('empty.spec.ts', '');
  git('add', '-A');
  for (const context of ['-U0', '-U3']) {
    const text = git('diff', '--cached', '--relative', '--src-prefix=a/', '--dst-prefix=b/', '-M', context);
    assert.match(text, /^\+\+\+ b\/with space\.spec\.ts\t$/m);
    assert.match(text, /^\+\+\+ "b\/\\343/m);
    assert.match(text, /^\+\+\+ b\/deleted\.spec\.ts$/m);
    const diff = selected(text);
    assert.equal(diff.files, 3, text);
    assert.deepEqual(places(diff), ['plain.spec.ts:7', 'with space.spec.ts:4', 'ログイン.spec.ts:4']);
  }
  assert.deepEqual(selected(''), { file: 'changes.diff', files: 0, findings: [], totals: { error: 0, warning: 0, info: 0 } });
  // The header and the signature of git format-patch are not a part of a hunk.
  assert.equal(selected('From 1\nSubject: x\n\n---\n plain.spec.ts | 1 +\n\n--- a/plain.spec.ts\n+++ b/plain.spec.ts\n@@ -6,0 +7 @@\n+x\n-- \n2.0\n').findings.length, 1);
  assert.equal(run(['--diff', 'changes.diff']).status, 0);
});

test('reads quoted paths and line ends of other systems', t => {
  const { write, selected } = project(t);
  write('a"\t\\.spec.ts', spec(wait));
  assert.deepEqual(places(selected('--- /dev/null\n+++ "b/a\\"\\t\\\\.spec.ts"\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n')), ['a"?\\.spec.ts:3']);
  write('b.spec.ts', spec(wait));
  assert.deepEqual(places(selected('--- a/b.spec.ts\r\n+++ b/b.spec.ts\r\n@@ -2,0 +3 @@\r\n+c\r\n')), ['b.spec.ts:3']);
});

test('T25 refuses unusable options without writing a file', t => {
  const { file, write, run, fail } = project(t);
  write('a.spec.ts', spec(wait));
  write('run.json', '{"suites": [{"specs": []}]}');
  const outputs = ['--out', 'out', '--baseline', 'base.json', '--update-baseline'];
  const unchanged = () => { for (const name of ['out', 'base.json']) assert.equal(fs.existsSync(file(name)), false); };
  for (const name of ['--input', '--baseline', '--history', '--diff'])
    for (const args of [[name, 'run.json', name, 'run.json'], [name + '=x', name, 'y']]) fail([...args, '--out', 'out'], name + ' can be given only once.');
  fail(['--annotate', '--json', ...outputs], '--annotate cannot be combined with --json.');
  fail(['--diff', '', ...outputs], 'Check the paths. See --help.');
  const refuse = (text, message) => {
    write('changes.diff', text);
    fail(['--diff', 'changes.diff', '--annotate', ...outputs], message);
  };
  const head = '--- a/a.spec.ts\n+++ b/a.spec.ts\n';
  for (const text of ['\n', 'text\n', head, head + 'x\n', head + '@@ -1 +1 @@\n', head + '@@ -1 +1,2 @@\n-a\n+b\n', head + '@@ -1 +1 @@\n-a\n+b\n+c\n',
    head + '@@ -1 +1 @@\n-a\n+b\n c\n', head + '@@ -1 +1 @@\n-a\n-b\n+c\n', head + '@@ -a +1 @@\n+a\n', '@@ -1 +1 @@\n-a\n+b\n',
    '--- a.spec.ts\n+++ a.spec.ts\n@@ -0,0 +1 @@\n+a\n', '--- i/a.spec.ts\n+++ w/a.spec.ts\n@@ -0,0 +1 @@\n+a\n', '--- a/a.spec.ts\n+++ "b/a\\q"\n@@ -0,0 +1 @@\n+a\n',
    'diff --cc a.spec.ts\n--- a/a.spec.ts\n+++ b/a.spec.ts\n@@@ -1,0 -1,0 +1,1 @@@\n++a\n', ' '.repeat(64 * 1024 * 1024 + 1)]) refuse(text, unreadable);
  for (const name of ['missing.diff', '.']) fail(['--diff', name, ...outputs], unreadable);
  for (const name of ['missing.spec.ts', '../' + path.basename(file('.')) + '.ts', '/etc/passwd', file('a.spec.ts')])
    refuse(`--- /dev/null\n+++ b/${name}\n@@ -0,0 +1 @@\n+a\n`, mismatch);
  unchanged();
  // A missing file is not an error when the diff adds no line to it.
  write('changes.diff', '--- a/gone.spec.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n--- a/other.spec.ts\n+++ b/other.spec.ts\n@@ -1 +0,0 @@\n-a\n');
  assert.equal(run(['--diff', 'changes.diff']).status, 0);
  const last = run(['--fail-on', 'warning', '--fail-on', 'none', '--out', 'first', '--out', 'second']);
  assert.equal(last.status, 0, last.stderr);
  assert.deepEqual([fs.existsSync(file('first')), fs.existsSync(file('second'))], [false, true]);
});

test('T28 annotates the findings that the options select', t => {
  const { write, run } = project(t);
  write('a.spec.ts', spec(wait + wait) + "test.only('b', () => {});\ntest.skip('c', () => {});\n");
  write('b.spec.ts', spec(wait + '  expect(1).toBe(1);\n'));
  const plain = run([]).stdout, text = run(['--annotate']).stdout;
  assert.ok(text.startsWith(plain));
  const lines = commands(text);
  assert.equal(text, plain + lines.join('\n') + '\n');
  assert.match(lines[0], /^::error file=a\.spec\.ts,line=6,col=\d+,title=E2E Analyzer focused-test::\S/);
  const at = output => commands(output).map(line => /^::(\w+) file=(.*?),line=(\d+),col=\d+,title=E2E Analyzer ([\w-]+)::/.exec(line).slice(1).join(' '));
  assert.deepEqual(at(text), ['error a.spec.ts 6 focused-test', 'warning a.spec.ts 3 fixed-wait', 'warning a.spec.ts 4 fixed-wait', 'warning b.spec.ts 3 fixed-wait',
    'notice a.spec.ts 7 skipped-test']);

  write('changes.diff', '--- a/a.spec.ts\n+++ b/a.spec.ts\n@@ -3,0 +4 @@\n+x\n--- a/b.spec.ts\n+++ b/b.spec.ts\n@@ -2,0 +3 @@\n+x\n');
  const diff = ['--annotate', '--diff', 'changes.diff'];
  assert.deepEqual(at(run(diff).stdout), ['warning a.spec.ts 4 fixed-wait', 'warning b.spec.ts 3 fixed-wait']);

  write('a.spec.ts', spec(wait));
  assert.equal(run(['--baseline', 'base.json', '--update-baseline', '--annotate']).stdout.includes('::'), false);
  write('a.spec.ts', spec(wait + wait) + "test.only('b', () => {});\ntest.skip('c', () => {});\n");
  const base = ['--annotate', '--baseline', 'base.json'];
  assert.deepEqual(at(run(base).stdout), ['error a.spec.ts 6 focused-test', 'warning a.spec.ts 3 fixed-wait', 'warning a.spec.ts 4 fixed-wait', 'notice a.spec.ts 7 skipped-test']);
  assert.deepEqual(at(run([...base, '--diff', 'changes.diff']).stdout), ['warning a.spec.ts 4 fixed-wait']);
});

test('T28 escapes the paths and prints ten annotations of each kind', { skip: process.platform === 'win32' }, t => {
  const { write, run } = project(t);
  const name = 'a,b:c%d\r\ne\u001b.spec.ts';
  write(name, spec(wait.repeat(12) + '  await page.click("a");\n'));
  const lines = commands(run(['--annotate']).stdout);
  assert.deepEqual(lines.map(line => line.split(' ')[0]), [...Array(10).fill('::warning'), '::notice']);
  assert.ok(lines.every(line => line.includes(' file=a%2Cb%3Ac%25d%0D%0Ae?.spec.ts,line=')), lines[0]);
  assert.match(lines[9], /,line=12,col=9,/);
});

test('T29 the path of an annotation begins at the workspace', t => {
  const { root, write, run, env, file } = project(t);
  write('web/e2e/a.spec.ts', spec(wait));
  const paths = (args, options) => commands(run([...args, '--annotate'], options).stdout).map(line => /file=(.*?),line/.exec(line)[1])[0];
  const workspace = value => ({ env: { ...env, GITHUB_WORKSPACE: value } });
  assert.equal(paths(['web'], workspace(root)), 'web/e2e/a.spec.ts');
  assert.equal(paths(['.'], { cwd: file('web/e2e'), ...workspace(root) }), 'web/e2e/a.spec.ts');
  assert.equal(paths(['web']), 'web/e2e/a.spec.ts');
  assert.equal(paths(['.'], { cwd: file('web') }), 'e2e/a.spec.ts');
  assert.equal(paths(['../..'], { cwd: file('web/e2e') }), 'web/e2e/a.spec.ts');
  assert.equal(paths(['web'], workspace(file('missing'))), 'e2e/a.spec.ts');
});

test('T30 a repeated report is refused by both commands', t => {
  const { root, file, write, fail } = project(t);
  const report = status => JSON.stringify({ suites: [{ specs: [{ file: 'a.spec.ts', line: 1, title: 'a', tests: [{ status, results: [{ status, duration: 1 }] }] }] }] });
  write('failed.json', report('failed'));
  write('passed.json', report('passed'));
  const args = ['--input', 'failed.json', '--input=passed.json', '--out', 'out'];
  fail([...args, '--fail-on', 'warning'], '--input can be given only once.');
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.resolve(__dirname, '../cli.cjs'), 'analyze', ...args], { cwd: root, encoding: 'utf8' });
  assert.deepEqual([status, stdout, stderr], [1, '', 'E2E Analyzer: --input can be given only once.\n']);
  assert.equal(fs.existsSync(file('out')), false);
});
