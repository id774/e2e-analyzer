#!/usr/bin/env node
// cli.cjs: Command line interface for timing analysis and benchmarks.
//
// Description:
// Analyzes recorded runs and runs the demo, the benchmark, and the fault
// verification of the bundled sample.
//
// Usage:
// node cli.cjs analyze --input <dir|report.json> --out <dir>
// node cli.cjs demo|bench|faults [options]
//
// Requirements:
// Node.js 22 or newer. demo, bench, and faults also need npm ci and Chromium.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Use the name E2E Audit in messages.
// v1.1 2026-12-29
//      Refuse a repeated --input option, and name the command in the usage.
// v1.0 2026-12-28
//      Initial release.

const { parseArgs } = require('node:util');
const { measure } = require('./lib/measure.cjs');

function number(value, min, max) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    throw Error('Enter an integer from ' + min + ' to ' + max + '.');
  return Number(value);
}

async function main([mode, ...args]) {
  if (!['analyze', 'demo', 'bench', 'faults'].includes(mode))
    throw Error('Usage: node cli.cjs analyze --input <dir|report.json> --out <dir>, or node cli.cjs demo|bench|faults [options]');
  const keys = mode === 'analyze' ? ['input', 'out'] : mode === 'bench'
    ? ['warmup', 'runs', 'workers', 'latency-ms'] : ['workers', 'latency-ms'];
  const { values, tokens } = parseArgs({ args, tokens: true, options: Object.fromEntries(keys.map(k => [k, { type: 'string' }])) });
  if (mode === 'analyze') {
    // Only the last value would be used, and an earlier report would be ignored silently.
    if (tokens.filter(token => token.name === 'input').length > 1) throw Error('--input can be given only once.');
    if (!values.input) throw Error('--input is required.');
    return require('./lib/output.cjs').diagnose(values.input, values.out ?? 'artifacts/diagnosis');
  }
  const dir = await measure({
    mode, warmup: number(values.warmup ?? (mode === 'bench' ? 1 : 0), 0, 100),
    runs: number(values.runs ?? (mode === 'bench' ? 5 : 1), 1, 100),
    workers: number(values.workers ?? 1, 1, 12),
    latencyMs: number(values['latency-ms'] ?? process.env.LATENCY_MS ?? 120, 0, 2000),
  });
  if (!require('./lib/output.cjs').publish(dir)) process.exitCode = 1;
}
main(process.argv.slice(2)).catch(err => {
  console.error('E2E Audit:', err.message);
  process.exitCode = 1;
});
