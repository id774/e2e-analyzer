// scan.cjs: Command behavior of e2e-audit.
//
// Description:
// Parses the options, runs the project scan, compares it with a baseline, a
// diff, and earlier runs, and prints or saves the result.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Use the names E2E Audit and e2e-audit in the help and messages.
// v1.1 2026-12-29
//      Add the options --baseline, --update-baseline, --history, --diff, and
//      --annotate, and refuse a repeated input file.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { version } = require('../package.json');
const { scan, clean, within } = require('./project.cjs');
const { describe, terminal, annotations, checkOutput, save } = require('./scan-report.cjs');
const { readBaseline, writeBaseline, compareBaseline } = require('./baseline.cjs');
const { compareHistory } = require('./history.cjs');
const { readDiff, selectFindings } = require('./diff.cjs');

const help = `E2E Audit ${version} · local Playwright diagnostics
Usage: e2e-audit [directory] [options]

  --input FILE       Analyze this Playwright JSON report in addition to source
  --no-report        Disable automatic report discovery
  --out DIR          Write e2e-audit.html and e2e-audit.json
  --layers MODE      preview (local rules) or openai (send matcher and signal labels to OpenAI)
  --history DIR      Compare the report with the earlier Playwright JSON reports in this directory
  --diff FILE        Show the findings on the lines that this unified diff adds
  --baseline FILE    Apply --fail-on only to findings that are not in this file
  --update-baseline  Write the current findings to the --baseline file
  --annotate         Print the findings as GitHub Actions annotations
  --json             Print the complete JSON summary to stdout
  --fail-on LEVEL    none (default), error, or warning
  -h, --help         Show help
  -v, --version      Show version

Paths are relative to the working directory. No tests or config code are run.
Exit: 0 completed, 1 findings at the selected threshold, 2 invalid input or usage.`;

// Returns the path from the workspace of GitHub Actions to the scanned directory, or an empty text
// when the directory is outside.
function workspacePrefix(root) {
  let workspace = path.resolve(process.env.GITHUB_WORKSPACE || '.');
  try { workspace = fs.realpathSync(workspace); } catch { /* A missing workspace contains no file. */ }
  const prefix = within(workspace, root) ? path.relative(workspace, root) : '';
  return prefix && prefix.split(path.sep).join('/') + '/';
}

// The options --diff and --baseline each limit the annotated findings. An annotation can state a line
// break in a path, which the other outputs replace.
function annotated(result, root, paths) {
  const { increased } = result.baseline ?? {}, prefix = workspacePrefix(root);
  return (result.diff ?? result).findings
    .filter(f => !increased || increased.some(item => item.file === f.file && item.rule === f.rule))
    .map(f => ({ ...f, file: (prefix + paths.get(f.file)).replace(/[^\r\n]+/g, clean) }));
}

async function diagnose(args) {
  const { values: v, positionals, tokens } = parseArgs({ args, allowPositionals: true, tokens: true, options: {
    layers: { type: 'string' }, input: { type: 'string' }, out: { type: 'string' }, 'no-report': { type: 'boolean' },
    history: { type: 'string' }, diff: { type: 'string' }, annotate: { type: 'boolean' },
    baseline: { type: 'string' }, 'update-baseline': { type: 'boolean' },
    'fail-on': { type: 'string', default: 'none' }, json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } });
  if (v.help || v.version) return console.log(v.help ? help : version);
  // Only the last value would be used, and an earlier file would be ignored silently.
  for (const name of ['input', 'baseline', 'history', 'diff'])
    if (tokens.filter(token => token.name === name).length > 1) throw Error('--' + name + ' can be given only once.');
  if (positionals.length > 1 || [v.input, v.out, v.baseline, v.history, v.diff].includes('')) throw Error('Check the paths. See --help.');
  if (v.input && v['no-report']) throw Error('--no-report cannot be combined with --input.');
  if (v['update-baseline'] && !v.baseline) throw Error('--update-baseline requires --baseline.');
  if (v.history && v['no-report']) throw Error('--history cannot be combined with --no-report.');
  if (v.annotate && v.json) throw Error('--annotate cannot be combined with --json.');
  const level = v['fail-on'];
  if (!['none', 'warning', 'error'].includes(level)) throw Error('--fail-on must be none, warning or error.');
  let root;
  try {
    root = fs.realpathSync(positionals[0] ?? '.');
    if (!fs.statSync(root).isDirectory()) throw Error();
  } catch { throw Error('Expected an existing directory. Use --input for Playwright JSON.'); }
  const baselineFile = v.baseline && path.resolve(v.baseline);
  let baseline = baselineFile && !v['update-baseline'] ? readBaseline(baselineFile) : null;
  const diff = v.diff && readDiff(path.resolve(v.diff), root);
  const { assertions, current, paths, ...data } = scan(root, {
    input: v.input && path.resolve(v.input), auto: !v['no-report'], layers: v.layers !== undefined, history: v.history !== undefined,
  });
  const result = describe(data, version);
  if (v.history) result.history = compareHistory(path.resolve(v.history), current, root);
  if (diff) result.diff = selectFindings(diff, result.findings);
  if (v.layers !== undefined) result.layers = await require('./layers.cjs').analyzeLayers(assertions, v.layers);
  // A refused output directory must not leave a changed baseline behind.
  if (v['update-baseline'] && v.out) checkOutput(path.resolve(v.out));
  if (v['update-baseline']) baseline = writeBaseline(baselineFile, result);
  if (baseline) result.baseline = compareBaseline(baseline, result, root, baselineFile);
  if (v.out) save(path.resolve(v.out), result);
  if (v.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(terminal(result));
    if (v.out) console.log('Saved ' + path.join(v.out, 'e2e-audit.html') + ' and e2e-audit.json');
    if (v['update-baseline']) console.log('Updated the baseline ' + v.baseline);
    if (v.annotate) for (const line of annotations(annotated(result, root, paths))) console.log(line);
  }
  const { error, warning } = (result.baseline ?? result).totals;
  if ((level !== 'none' && error) || (level === 'warning' && warning)) process.exitCode = 1;
}

async function run(args) {
  try { await diagnose(args); }
  catch (err) {
    process.exitCode = 2;
    console.error('E2E Audit:', err.message);
  }
}
module.exports = { run };
