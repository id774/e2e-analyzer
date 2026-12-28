// output.cjs: Writing of analysis results and run references.
//
// Description:
// Combines related runs and writes summary.json and index.html.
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

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { analyze } = require('./analyze.cjs');
const { summarize, read } = require('./results.cjs');
const { render, terminal } = require('./report.cjs');

function compatible(a, b) {
  return isDeepStrictEqual(a.environment, b.environment) && !a.codeChanged && !b.codeChanged &&
    a.options.workers === b.options.workers && a.options.latencyMs === b.options.latencyMs;
}

function bundle(dir, refs) {
  const result = {};
  for (const [key, id] of Object.entries(refs)) {
    if (!['benchmark', 'zero', 'validation'].includes(key) || !/^[\w-]+$/.test(id))
      throw Error('Invalid run reference.');
    result[key] = summarize(path.join(path.dirname(dir), id));
  }
  const base = result.benchmark ?? result.zero;
  if (base && result.validation) result.sameConditions = compatible(base, result.validation);
  return result;
}

function write(dir, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(data, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'index.html'), render(data));
  terminal(data);
  console.log(path.join(dir, 'index.html'));
}

function publish(dir) {
  const latest = path.join(path.dirname(dir), 'latest');
  const { options, id } = read(path.join(dir, 'run.json'));
  const previous = path.join(latest, 'refs.json');
  const refs = fs.existsSync(previous) ? read(previous) : {};
  let key = 'benchmark';
  if (options.mode === 'demo') {
    // A single demo never inherits a previous quality result.
    for (const name of Object.keys(refs)) delete refs[name];
  } else if (options.mode === 'faults') key = 'validation';
  else if (options.latencyMs === 0) key = 'zero';
  else delete refs.zero;
  refs[key] = id;
  fs.writeFileSync(path.join(dir, 'refs.json'), JSON.stringify(refs, null, 2));
  const data = bundle(dir, refs);
  write(dir, data);
  const link = latest + '-' + id;
  fs.symlinkSync(id, link, 'dir');
  fs.renameSync(link, latest);
  return data[key].ok;
}

function diagnose(input, out) {
  const source = fs.realpathSync(input);
  if (fs.statSync(source).isFile()) return write(out, { diagnosis: analyze(read(source)) });
  if (fs.existsSync(out) && fs.realpathSync(out) === source) throw Error('Choose an output directory other than the run directory.');
  const file = path.join(source, 'refs.json');
  const data = fs.existsSync(file) ? bundle(source, read(file)) : { benchmark: summarize(source) };
  write(out, data);
}
module.exports = { diagnose, publish, compatible };
