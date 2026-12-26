#!/usr/bin/env node
const { parseArgs } = require('node:util');
const { measure } = require('./lib/measure.cjs');

function number(value, min, max) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    throw Error('整数を指定してください (' + min + '〜' + max + ')');
  return Number(value);
}

async function main([mode, ...args]) {
  if (!['analyze', 'demo', 'bench', 'faults'].includes(mode))
    throw Error('e2e-analyzer analyze --input <dir|report.json> --out <dir> | demo | bench | faults');
  const keys = mode === 'analyze' ? ['input', 'out'] : mode === 'bench'
    ? ['warmup', 'runs', 'workers', 'latency-ms'] : ['workers', 'latency-ms'];
  const { values } = parseArgs({ args, options: Object.fromEntries(keys.map(k => [k, { type: 'string' }])) });
  if (mode === 'analyze') {
    if (!values.input) throw Error('--input が必要です');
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
  console.error('E2E Analyzer:', err.message);
  process.exitCode = 1;
});
