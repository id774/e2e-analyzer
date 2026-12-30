// measure.cjs: Benchmark and fault verification runner.
//
// Description:
// Plans the runs, starts each one in a new process, and records its report,
// conditions, and elapsed time.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-31
//      Pass the report path in E2E_AUDIT_REPORT.
// v1.0 2026-12-28
//      Initial release.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');

const methods = ['slow', 'lean', 'fork'];
const faults = {
  coupon: ['C02', 'CHECK_TOTAL', 1100, 1300],
  shipping: ['C03', 'CHECK_TOTAL', 2000, 2300],
  decline: ['C09', 'CHECK_STATUS', 'failed', 'completed'],
  duplicate: ['C01', 'CHECK_COUNT', 1, 2],
  cart: ['C01', 'CHECK_CART', 1, 2],
};

function schedule({ mode, warmup, runs }) {
  if (mode === 'faults') {
    return ['none', ...Object.keys(faults)].flatMap(bug =>
      methods.map(method => ({ method, bug, stage: bug === 'none' ? 'control' : 'fault' })));
  }
  function rounds(stage, n) {
    return Array.from({ length: n }, (_, i) => methods.map((_, j) => ({
      stage, round: i + 1, method: methods[(i + j) % 3], bug: 'none',
    }))).flat();
  }
  return [...rounds('warmup', warmup), ...rounds('sample', runs)];
}

function environment() {
  const hash = createHash('sha256');
  for (const file of ['package-lock.json', 'playwright.config.cjs', 'app/server.cjs',
    'cases.cjs', 'tests/checkout.spec.cjs', 'lib/test.cjs', 'lib/reporter.cjs', 'lib/measure.cjs']) {
    hash.update(file).update(fs.readFileSync(file));
  }
  return {
    code: hash.digest('hex'), os: [os.platform(), os.release(), os.arch()].join(' '),
    cpus: os.cpus().length, cpu: os.cpus()[0]?.model, node: process.version,
    playwright: require('@playwright/test/package.json').version,
  };
}

async function execute(dir, entry, options) {
  const report = path.resolve(dir, entry.report);
  const args = [require.resolve('@playwright/test/cli'), 'test', '--project', entry.method,
    '--workers', String(options.workers), '--retries', '0', '--output', path.resolve(dir, 'pw-output')];
  if (entry.bug !== 'none') args.push('--grep', '(^| )' + faults[entry.bug][0] + '$');
  const env = { ...process.env, E2E_AUDIT_REPORT: report, BUG: entry.bug, LATENCY_MS: String(options.latencyMs) };
  const detached = process.platform !== 'win32';
  entry.started = new Date().toISOString();
  const start = performance.now();
  const child = spawn(process.execPath, args, { env, detached, stdio: 'inherit' });
  let killTimer;
  function stop() {
    entry.interrupted = true;
    function signal(name) {
      try {
        if (detached && child.pid) process.kill(-child.pid, name);
        else child.kill(name);
      } catch (err) {
        if (err.code !== 'ESRCH') throw err;
      }
    }
    signal('SIGTERM');
    killTimer ??= setTimeout(() => signal('SIGKILL'), 5000);
  }
  const timeout = setTimeout(stop, 300_000);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  try {
    [entry.exitCode, entry.signal] = await once(child, 'close');
  } catch (err) {
    entry.exitCode = null;
    entry.error = err.code;
  } finally {
    entry.elapsedMs = performance.now() - start;
    clearTimeout(timeout);
    clearTimeout(killTimer);
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
  if (fs.existsSync(report + '.version')) entry.browser = fs.readFileSync(report + '.version', 'utf8');
}

async function measure(options) {
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + options.mode + '-' + randomUUID().slice(0, 8);
  const dir = path.join('artifacts', id);
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  const plan = schedule(options);
  const run = { id, options, environment: environment(), planned: plan.length, entries: [] };
  const save = () => fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2));
  save();
  for (const entry of plan) {
    const order = run.entries.length + 1;
    entry.report = 'raw/' + order + '-' + entry.method + '-' + entry.bug + '.json';
    await execute(dir, entry, options);
    run.entries.push(entry);
    save();
    console.log(order + '/' + plan.length, entry.stage, entry.method, entry.bug,
      (entry.elapsedMs / 1000).toFixed(3) + 's', 'exit=' + entry.exitCode);
    if (entry.interrupted) break;
  }
  if (run.environment.code !== environment().code) run.codeChanged = true;
  save();
  return dir;
}

module.exports = { measure, methods, faults, schedule };
