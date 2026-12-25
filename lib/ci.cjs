// Only the local demo runs are eligible for export. Omit free-form failures.
const fs = require('node:fs');
const { render } = require('./report.cjs');
const data = JSON.parse(fs.readFileSync('artifacts/latest/summary.json', 'utf8'));
const lines = [];
for (const r of [data.benchmark, data.zero, data.validation].filter(Boolean)) {
  for (const e of r.entries) {
    if (e.diagnosis?.firstFailure) e.diagnosis.firstFailure.message = e.evidence?.check ?? '実行ログを確認';
    delete e.error;
  }
  const label = r.options.mode + ' ' + r.options.latencyMs + ' ms';
  lines.push('- ' + label + '　' + (r.ok ? '成功' : '失敗'));
  if (r.times) {
    for (const [name, t] of Object.entries(r.times)) {
      lines.push('  - ' + name + '　' + (t.median == null ? '欠測' : (t.median / 1000).toFixed(3) + ' 秒'));
    }
  } else {
    for (const [name, n] of Object.entries(r.detected)) lines.push('  - ' + name + '　' + n + '/5');
  }
}
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n' + lines.join('\n') + '\n');
fs.mkdirSync('artifacts/export', { recursive: true });
fs.writeFileSync('artifacts/export/summary.json', JSON.stringify(data, null, 2));
fs.writeFileSync('artifacts/export/index.html', render(data));
