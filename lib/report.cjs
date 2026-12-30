// report.cjs: HTML and terminal rendering of timing results.
//
// Description:
// Renders benchmark, fault verification, and single run results.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Use the name E2E Audit in the page.
// v1.1 2026-12-29
//      Show when setup hooks were not measured.
// v1.0 2026-12-28
//      Initial release.

const fs = require('node:fs');
const { methods, faults } = require('./measure.cjs');
const esc = s => String(s ?? 'not measured').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const sec = n => Number.isFinite(n) ? (n / 1000).toFixed(3) + ' s' : 'not measured';
const diff = d => !d ? 'withheld' : sec(d.ms) + ' (' +
  (d.percent == null ? 'percentage unavailable' : d.percent.toFixed(1) + '%') + ')';
const place = s => [s.file, s.line, s.column].filter(Boolean).join(':') || 'not measured';
const length = n => n == null ? 'not measured' : String(n);

function table(headers, rows) {
  return `<div class="scroll"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function comparison(run) {
  const { options, ok, times, primary, waitRemoval } = run;
  const max = Math.max(1, ...methods.map(m => times[m].median));
  return `<section><h2>Added latency ${esc(options.latencyMs)} ms · ${options.runs === 1 ? 'single run for reference' : 'median elapsed time'}</h2>
    ${ok ? '' : '<p class="alert">Some runs failed or are missing. Only successful runs are shown for reference, and no time saving is reported.</p>'}
    ${methods.map(m => `<div class="bar ${m}"><b>${m}</b><div class="track"><div style="width:${(100 * times[m].median / max).toFixed(2)}%"></div></div>
      <strong>${sec(times[m].median)}</strong></div>`).join('')}
    <div class="effect"><b>Additional time saved (lean → fork)</b><strong>${diff(primary)}</strong></div>
    <p>Time saved by removing fixed waits (slow → lean): ${diff(waitRemoval)}. A negative value means the run took longer.</p>
    ${table(['Method', 'Valid runs', 'Minimum', 'Median', 'Maximum'], methods.map(m => {
      const t = times[m];
      return [m, t.n + ' / ' + options.runs, sec(t.min), sec(t.median), sec(t.max)];
    }))}
    </section>`;
}

function detection(run, same) {
  const status = (bug, method) => run.entries.find(e => e.bug === bug && e.method === method)?.outcome ?? 'not run';
  return `<section><h2>Fault detection</h2>${!run ? '<p>The fault tests have not been run.</p>' : `
    ${same === false ? '<p class="alert">The fault tests ran under different conditions, so they do not vouch for the speed comparison.</p>' : ''}
    <p>${run.ok ? '✓ The normal controls passed and all 15 fault runs detected their fault.' : '⚠ The normal controls or the fault detection are incomplete.'}</p>
    ${table(['Fault and case', 'Check (expected → actual)', ...methods], [
      ['Normal control', 'All 12 cases', ...methods.map(m => status('none', m))],
      ...Object.entries(faults).map(([bug, [id, check, expected, actual]]) =>
        [bug + ' · ' + id, check + ': ' + expected + ' → ' + actual, ...methods.map(m => status(bug, m))]),
      ['Detected', '5 injected faults', ...methods.map(m => run.detected[m] + ' / 5')],
    ])}`}
    <p>The flow from login to order runs without interruption in 12 of 12 cases for slow and lean, and in 1 of 12 cases (C01) for fork. The fork setup does not include a purchase. The detection rate applies only to these five faults.</p></section>`;
}

function diagnosis(d) {
  if (!d) return '<p>No diagnosis data.</p>';
  const { waits, firstFailure } = d;
  return `<p>Tests: ${d.tests} / Attempts: ${d.attempts} / Skipped: ${d.skipped} / Retries: ${d.retries}</p>
    ${firstFailure ? `<p class="alert">First failure: ${esc(firstFailure.project)} ${esc(firstFailure.title)} · ${esc(firstFailure.message)}</p>` : ''}
    ${table(['Playwright elapsed', 'Test total', 'Setup', 'Body', 'Fixed waits'], [[d.wallMs, d.testMs, d.setupMs, d.bodyMs, d.waitMs].map(sec)])}
    <p>Fixed waits: ${length(waits.count)} · ${waits.count && waits.configuredMs == null ? '' : `Configured total: ${sec(waits.configuredMs)} · `}Measured total: ${sec(waits.measuredMs)}</p>
    ${waits.locations.length ? table(['Call site', 'Times run', 'Configured per call', 'Measured total'], waits.locations.map(s =>
      [place(s), length(s.count), s.ms == null && s.measuredMs != null ? 'Measured average: ' + sec(s.measuredMs / s.count) : sec(s.ms), sec(s.measuredMs)])) : ''}
    ${d.sharedHooks ? '' : '<p>Shared setup hooks: not measured</p>'}
    ${d.sharedHooks?.length ? table(['Shared setup hook', 'Project', 'Tests', 'Total without waits and fixtures'],
      d.sharedHooks.map(h => [place(h), h.project, h.count, sec(h.durationMs)])) : ''}
    ${d.prefixes.length ? table(['Shared opening steps', 'Project', 'Tests', 'Total without waits'],
      d.prefixes.map(p => [p.steps.join(' → '), p.project, p.count, sec(p.durationMs)])) : ''}
    ${d.findings.length ? table(['Evidence', 'Recommended change', 'Side effects to check'], d.findings.map(f => [f.evidence, f.recommendation, f.risk])) : ''}
    <details><summary>Slowest tests and time by operation</summary>
    ${table(['Project', 'Test', 'Total across attempts'], d.slowest.map(s => [s.project, s.title, sec(s.durationMs)]))}
    ${table(['Operation', 'Times run', 'Time without child operations and waits'], d.steps.map(s => [s.title, s.count, sec(s.durationMs)]))}
    </details>`;
}

function conditions(run) {
  const { options: o, environment: e } = run;
  return `<p><b>${esc(o.mode)} · ${esc(o.latencyMs)} ms</b> · Workers: ${esc(o.workers)} · Warm-up rounds: ${o.mode === 'faults' ? 'none' : esc(o.warmup)}<br>
    ${esc(e.os)} / ${esc(e.cpu)} × ${esc(e.cpus)} / Node ${esc(e.node)} / Playwright ${esc(e.playwright)} / Chromium ${esc(e.browser)}
    <br><code>${esc(run.id)} · SHA-256 ${esc(e.code)}</code></p>`;
}

function render(data) {
  const { benchmark, zero, validation, sameConditions, diagnosis: single } = data;
  const runs = [benchmark, zero, validation].filter(Boolean);
  const base = benchmark ?? zero;
  const examples = methods.map(m => base?.entries.find(e => e.method === m && e.stage === 'sample')).filter(Boolean);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>E2E Audit | Run diagnostics</title><style>${fs.readFileSync(require.resolve('./report.css'), 'utf8')}</style></head>
    <body><main><header><b>E2E Audit</b><span>PLAYWRIGHT / RUN DIAGNOSTICS</span></header>
    <h1>${single ? 'Test timing analysis' : base ? 'Checkout test run time' : 'Fault test results'}</h1>
    ${single ? `<section>${diagnosis(single)}</section>` : `
    ${base ? comparison(base) : ''}${detection(validation, sameConditions)}
    ${benchmark && zero ? comparison(zero) : ''}
    ${examples.length ? `<section><h2>Causes and locations</h2><p>The first measured round is shown.</p>
    ${examples.map(e => `<h3>${esc(e.method)}</h3>${diagnosis(e.diagnosis)}`).join('')}</section>` : ''}
    <section><h2>Conditions and limitations</h2>${runs.map(conditions).join('')}
    <p>Elapsed time includes starting and stopping the process, browser, and server, as well as saving and restoring state. Retries and traces are disabled. Setup and body times come from the recorded steps without fixed waits. Teardown and other work mean that their sum does not match the elapsed time.</p>
    <p>The fork method copies only the member state held in the memory of the local server. It can miss defects in browser history, expiry, and screen transitions, so keep running lean to cover the whole path.</p>
    <p>This is a local experiment with a small sample. The results cannot be converted into the speed or cost of a real service. The whole GitHub Actions job, queueing, runner setup, dependency installation, and builds are not measured.</p></section>
    <section><h2>Raw data for each run</h2>${runs.map(r => `<h3>${esc(r.options.mode)} · ${esc(r.options.latencyMs)} ms</h3>
      ${table(['Order', 'Phase', 'Method', 'Elapsed', 'Exit code', 'Outcome', 'Source file'], r.entries.map((e, i) =>
      [i + 1, e.round ? e.stage + ' ' + e.round : e.bug, e.method, sec(e.elapsedMs), e.exitCode, e.outcome, e.report]))}
      ${r.entries.filter(e => e.outcome === 'execution-error').map(e => `<p class="alert">${esc(e.report)}: ${esc(e.error ?? e.diagnosis?.firstFailure?.message ?? 'Check the run conditions and test cases.')}</p>`).join('')}`).join('')}</section>`}
    </main></body></html>`;
}

function terminal(data) {
  if (data.diagnosis) return console.log(JSON.stringify(data.diagnosis, null, 2));
  for (const run of [data.benchmark, data.zero].filter(Boolean)) {
    console.log(run.options.latencyMs + 'ms', run.options.runs === 1 ? 'single run for reference' : 'median', run.ok ? 'ok' : 'comparison withheld');
    for (const m of methods) console.log(m, sec(run.times[m].median), 'n=' + run.times[m].n);
    console.log('lean → fork', diff(run.primary), '/ slow → lean', diff(run.waitRemoval));
  }
  if (data.sameConditions === false) console.log('The fault tests ran under different conditions.');
  console.log('Fault tests', data.validation?.detected ?? 'not run', data.validation ? (data.validation.ok ? 'passed' : 'failed') : '');
}
module.exports = { render, terminal };
