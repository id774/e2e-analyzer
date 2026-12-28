// scan.cjs: Command behavior of e2e-analyzer.
//
// Description:
// Parses the options, runs the project scan, compares it with a baseline, and
// prints or saves the result.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      Add the options --baseline and --update-baseline.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { version } = require('../package.json');
const { scan } = require('./project.cjs');
const { describe, terminal, save } = require('./scan-report.cjs');
const { readBaseline, writeBaseline, compareBaseline } = require('./baseline.cjs');

const help = `E2E Analyzer ${version} · local Playwright diagnostics
Usage: e2e-analyzer [directory] [options]

  --input FILE       Analyze this Playwright JSON report in addition to source
  --no-report        Disable automatic report discovery
  --out DIR          Write e2e-analyzer.html and e2e-analyzer.json
  --layers MODE      preview (local rules) or openai (send matcher and signal labels to OpenAI)
  --baseline FILE    Apply --fail-on only to findings that are not in this file
  --update-baseline  Write the current findings to the --baseline file
  --json             Print the complete JSON summary to stdout
  --fail-on LEVEL    none (default), error, or warning
  -h, --help         Show help
  -v, --version      Show version

Paths are relative to the working directory. No tests or config code are run.
Exit: 0 completed, 1 findings at the selected threshold, 2 invalid input or usage.`;

async function diagnose(args) {
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    layers: { type: 'string' }, input: { type: 'string' }, out: { type: 'string' }, 'no-report': { type: 'boolean' },
    baseline: { type: 'string' }, 'update-baseline': { type: 'boolean' },
    'fail-on': { type: 'string', default: 'none' }, json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } });
  if (v.help || v.version) return console.log(v.help ? help : version);
  if (positionals.length > 1 || v.input === '' || v.out === '' || v.baseline === '') throw Error('Check the paths. See --help.');
  if (v.input && v['no-report']) throw Error('--no-report cannot be combined with --input.');
  if (v['update-baseline'] && !v.baseline) throw Error('--update-baseline requires --baseline.');
  const level = v['fail-on'];
  if (!['none', 'warning', 'error'].includes(level)) throw Error('--fail-on must be none, warning or error.');
  let root;
  try {
    root = fs.realpathSync(positionals[0] ?? '.');
    if (!fs.statSync(root).isDirectory()) throw Error();
  } catch { throw Error('Expected an existing directory. Use --input for Playwright JSON.'); }
  const baselineFile = v.baseline && path.resolve(v.baseline);
  let baseline = baselineFile && !v['update-baseline'] ? readBaseline(baselineFile) : null;
  const { assertions, ...data } = scan(root, {
    input: v.input && path.resolve(v.input), auto: !v['no-report'], layers: v.layers !== undefined,
  });
  const result = describe(data, version);
  if (v.layers !== undefined) result.layers = await require('./layers.cjs').analyzeLayers(assertions, v.layers);
  if (v['update-baseline']) baseline = writeBaseline(baselineFile, result);
  if (baseline) result.baseline = compareBaseline(baseline, result, root, baselineFile);
  if (v.out) save(path.resolve(v.out), result);
  if (v.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(terminal(result));
    if (v.out) console.log('Saved ' + path.join(v.out, 'e2e-analyzer.html') + ' and e2e-analyzer.json');
    if (v['update-baseline']) console.log('Updated the baseline ' + v.baseline);
  }
  const { error, warning } = (result.baseline ?? result).totals;
  if ((level !== 'none' && error) || (level === 'warning' && warning)) process.exitCode = 1;
}

async function run(args) {
  try { await diagnose(args); }
  catch (err) {
    process.exitCode = 2;
    console.error('E2E Analyzer:', err.message);
  }
}
module.exports = { run };
