// ci.cjs: GitHub Actions job summary and export of benchmark results.
//
// Description:
// Writes the job summary and copies the exportable results, without free-form
// failure messages, to artifacts/export.
//
// Usage:
// node lib/ci.cjs
//
// Requirements:
// Node.js 22 or newer. The GITHUB_STEP_SUMMARY variable must be set.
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

// Only the local demo runs are eligible for export. Omit free-form failures.
const fs = require('node:fs');
const { render } = require('./report.cjs');
const data = JSON.parse(fs.readFileSync('artifacts/latest/summary.json', 'utf8'));
const lines = [];
for (const r of [data.benchmark, data.zero, data.validation].filter(Boolean)) {
  for (const e of r.entries) {
    if (e.diagnosis?.firstFailure) e.diagnosis.firstFailure.message = e.evidence?.check ?? 'See the run log.';
    delete e.error;
  }
  const label = r.options.mode + ' ' + r.options.latencyMs + ' ms';
  lines.push('- ' + label + ': ' + (r.ok ? 'passed' : 'failed'));
  if (r.times) {
    for (const [name, t] of Object.entries(r.times)) {
      lines.push('  - ' + name + ': ' + (t.median == null ? 'no data' : (t.median / 1000).toFixed(3) + ' s'));
    }
  } else {
    for (const [name, n] of Object.entries(r.detected)) lines.push('  - ' + name + ': ' + n + '/5');
  }
}
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n' + lines.join('\n') + '\n');
fs.mkdirSync('artifacts/export', { recursive: true });
fs.writeFileSync('artifacts/export/summary.json', JSON.stringify(data, null, 2));
fs.writeFileSync('artifacts/export/index.html', render(data));
