// acceptance.cjs: Acceptance check of the benchmark sequence.
//
// Description:
// Recomputes the documented benchmark results from the raw data and compares
// them with summary.json and index.html.
//
// Usage:
// node checks/acceptance.cjs [result directory]
//
// Requirements:
// Node.js 22 or newer. The results of the benchmark, zero latency, and fault runs.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.0 2026-12-28
//      Initial release.

// Independent acceptance check for the documented benchmark sequence.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = process.argv[2] ?? 'artifacts/latest';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const { benchmark, validation, zero, sameConditions } = read(path.join(root, 'summary.json'));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const seconds = ms => (ms / 1000).toFixed(3) + ' s';
assert.ok(benchmark.ok && zero.ok && validation.ok && sameConditions);
assert.equal(benchmark.options.latencyMs, 120);
assert.equal(zero.options.latencyMs, 0);
assert.equal(benchmark.entries.length, 18);
assert.deepEqual(validation.detected, { slow: 5, lean: 5, fork: 5 });
assert.equal(validation.entries.filter(e => e.outcome === 'detected-in-setup').length, 1);
const raw = read(path.join(path.dirname(fs.realpathSync(root)), benchmark.id, 'run.json'));
const medians = {};
for (const method of ['slow', 'lean', 'fork']) {
  const samples = raw.entries.slice(3).filter(e => e.method === method);
  assert.equal(samples.length, 5);
  const sorted = samples.map(e => e.elapsedMs).sort((a, b) => b - a);
  medians[method] = sorted[2];
  assert.deepEqual(benchmark.times[method], { n: 5, min: sorted[4], median: sorted[2], max: sorted[0] });
  assert.ok(html.includes(seconds(sorted[2])));
  for (const e of benchmark.entries.filter(e => e.method === method)) {
    assert.equal(e.cases.length, 12);
    assert.ok(e.cases.every(c => c.status === 'passed'));
    const { steps, waits } = e.diagnosis;
    const count = name => steps.find(s => s.title === name)?.count ?? 0;
    for (const name of ['login', 'cart', 'address']) assert.equal(count(name), method === 'fork' ? 2 : 12);
    assert.equal(count('restore'), method === 'fork' ? 11 : 0);
    assert.equal(waits.count, method === 'slow' ? 36 : 0);
    assert.equal(waits.configuredMs, method === 'slow' ? 14400 : 0);
  }
}
for (const [from, to, key] of [['lean', 'fork', 'primary'], ['slow', 'lean', 'waitRemoval']]) {
  const ms = medians[from] - medians[to];
  assert.equal(benchmark[key].ms, ms);
  const pct = (100 * ms / medians[from]).toFixed(1);
  assert.ok(html.includes(seconds(ms) + ' (' + pct + '%)'));
}
console.log('Verified that the conditions, detections, raw data, JSON, and HTML agree.');
