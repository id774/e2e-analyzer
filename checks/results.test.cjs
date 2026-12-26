const { test } = require('node:test');
const assert = require('node:assert/strict');
const { difference, stats, verdict } = require('../lib/results.cjs');
const { schedule } = require('../lib/measure.cjs');
const { render } = require('../lib/report.cjs');
const { analyze } = require('../lib/analyze.cjs');
const { compatible } = require('../lib/output.cjs');

test('中央値、ばらつき、欠測、負の短縮、ゼロ除算', () => {
  assert.deepEqual(stats([20, 40, 10, 30, 100]), { n: 5, min: 10, max: 100, median: 30 });
  assert.equal(stats([0, null, 20, NaN]).median, 10);
  assert.equal(stats([]).median, null);
  assert.deepEqual(difference(20, 30), { ms: -10, percent: -50 });
  assert.equal(difference(0, 30).percent, null);
  assert.equal(difference(null, 30), null);
});

test('予熱と本計測を分離し、開始順を循環させる', () => {
  const plan = schedule({ mode: 'bench', warmup: 1, runs: 5 });
  assert.equal(plan.length, 18);
  assert.equal(plan.filter(e => e.stage === 'warmup').length, 3);
  assert.equal(plan.slice(3).map(e => e.method[0]).join(''), 'slflfsfslslflfs');
  assert.equal(schedule({ mode: 'faults' }).length, 18);
});

const entry = { method: 'fork', bug: 'cart', exitCode: 1, browser: 'chromium', elapsedMs: 3 };
const mismatch = { id: 'C01', check: 'CHECK_CART', expected: 1, actual: 2, phase: 'setup' };
function fixture(message, status = 'failed', title = 'C01') {
  const result = { retry: 0, status, errors: message ? [{ message }] : [] };
  const spec = { title, tests: [{ projectName: 'fork', expectedStatus: 'passed', results: [result] }] };
  return { suites: [{ specs: [spec] }], stats: { status } };
}
const fault = extra => fixture('Error: MISMATCH ' + JSON.stringify({ ...mismatch, ...extra }));

test('代表ID・検査・両方の値・段階が一致した故障だけを認定', () => {
  assert.equal(verdict(entry, fault()).outcome, '準備段階で検出');
  for (const other of [{ id: 'C02' }, { check: 'CHECK_TOTAL' }, { expected: 2 }, { actual: 3 }, { phase: 'case' }])
    assert.equal(verdict(entry, fault(other)).outcome, '実行エラー');
  const wrongId = fault();
  wrongId.suites[0].specs[0].title = 'C010';
  assert.equal(verdict(entry, wrongId).outcome, '実行エラー');
});

test('正常結果を故障と偽った場合は見逃し、無関係な失敗と欠測は実行エラー', () => {
  const pass = fixture(null, 'passed');
  assert.equal(verdict({ ...entry, exitCode: 0 }, pass).outcome, '見逃し');
  for (const r of [pass, undefined, { suites: [] }, { suites: [{ specs: [] }] }, fixture('TypeError'),
    fixture('ECONNRESET'), fixture('browser failed'), fixture('timeout', 'timedOut'), fixture('MISMATCH {bad}')])
    assert.equal(verdict(entry, r).outcome, '実行エラー');
});

test('外部JSONのエスケープと異なる実行環境の切り分け', () => {
  const html = render({ diagnosis: analyze(fixture('<img onerror=alert(1)>', 'failed', '<script>')) });
  assert.doesNotMatch(html, /<script>|<img/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  const run = { environment: { code: 'one' }, options: { latencyMs: 120, workers: 1 } };
  assert.equal(compatible(run, run), true);
  assert.equal(compatible(run, { ...run, environment: { code: 'two' } }), false);
  assert.equal(compatible(run, { ...run, options: { ...run.options, latencyMs: 0 } }), false);
});

test('指定値が取れない固定待ちは実測平均を表示する', () => {
  const report = fixture(null, 'passed');
  report.suites[0].specs[0].tests[0].results[0].steps = [
    { title: 'Wait for timeout', category: 'pw:api', duration: 302, location: { file: 'a.spec.js', line: 4 } }];
  const html = render({ diagnosis: analyze(report) });
  assert.match(html, /実測平均 0\.302 秒/);
  assert.doesNotMatch(html, /設定合計/);
});
