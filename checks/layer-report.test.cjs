'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { describe, terminal, html } = require('../lib/scan-report.cjs');

const scan = { files: 1, declarations: 1, configs: [], findings: [], warnings: [] };
const row = {
  file: 'cart.spec.ts', line: 13, column: 5, matcher: 'toHaveText',
  signals: ['dom', 'total'], layer: 'split', confidence: 0.92,
  reason: 'The UI shows a calculated total.', task: 'Check discount boundaries in isolation.',
  example: 'expect(total(2)).toBe(2000)',
};
const report = (mode, rows) => describe({ ...scan, layers: {
  mode, rows, model: 'gpt-6-luna', requests: mode === 'preview' ? 0 : 1,
} }, '0.1.0');

test('test layers are opt-in and offline suggestions are clearly labeled', () => {
  for (const render of [terminal, html]) {
    assert.doesNotMatch(render(describe(scan, '0.1.0')), /Test layers/);
    const preview = render(report('preview', [{ ...row, confidence: null }]));
    assert.match(preview, /Offline preview · local rules only · no API calls/);
    assert.doesNotMatch(preview, /confidence|gpt-6-luna/);
    assert.match(render(report('preview', [])), /No supported assertions/);
  }
});

test('test layers show evidence, advisory recommendations and examples without affecting severity', () => {
  const data = report('openai', [row]);
  assert.deepEqual(data.totals, { error: 0, warning: 0, info: 0 });
  for (const render of [terminal, html]) {
    const text = render(data);
    for (const part of ['OpenAI Decisions · gpt-6-luna · 1 request', 'split · confidence 0.92',
      'cart.spec.ts:13:5', 'toHaveText · dom · total', row.reason, row.task, row.example,
      'No tests are skipped or changed automatically.']) assert.ok(text.includes(part), part);
  }
});

test('CLI bounds long reports and escapes control sequences, HTML escapes all rows', () => {
  const unsafe = { ...row, file: '<script>.spec.ts', reason: '\x1b[0m\nInjected', example: 'a < b && b > c' };
  const data = report('openai', [...Array(5).fill(unsafe), { ...row, task: '<img onerror=alert(1)>' }]);
  const text = terminal(data);
  assert.match(text, /\+1 more/);
  assert.doesNotMatch(text, /\x1b|\nInjected|<img/);
  const page = html(data);
  assert.match(page, /&lt;script&gt;\.spec\.ts/);
  assert.match(page, /a &lt; b &amp;&amp; b &gt; c/);
  assert.match(page, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(page, /<script>|<img/);
});
