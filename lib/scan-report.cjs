// scan-report.cjs: Rendering of source and report findings.
//
// Description:
// Builds the JSON summary, the terminal output, the HTML report, and the GitHub
// Actions annotations of the e2e-audit command.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Use the name E2E Audit in all output, and write e2e-audit.html and
//      e2e-audit.json.
// v1.1 2026-12-29
//      Show imported files, flaky tests, and the comparison with a baseline. Add
//      the rules for ineffective checks, the configuration review, the findings
//      in recorded tests and on changed lines, the comparison with earlier runs,
//      and the annotations.
// v1.0 2026-12-28
//      Initial release.

'use strict';
const fs = require('node:fs');
const path = require('node:path');

const rules = {
  'focused-test': ['error', 'Remove .only before merging. It can exclude other tests.'],
  'missing-await': ['error', 'Add await. The test can end before this call finishes, and a failure can be missed.'],
  'fixed-wait': ['warning', 'Wait for a visible result or a specific response instead of sleeping.'],
  'forced-action': ['warning', 'Check why normal actionability checks fail before forcing the action.'],
  'network-idle': ['warning', 'Assert the expected page state. Background requests can delay network idle.'],
  'swallowed-assertion': ['warning', 'Let this assertion fail the test. The error handler ignores its failure.'],
  'one-shot-check': ['warning', 'Use an assertion that waits, such as toHaveText. This value is read only once.'],
  'serial-suite': ['info', 'Check for shared state before running these tests in parallel.'],
  'skipped-test': ['info', 'Review the skipped coverage and track when to restore it.'],
  'no-assertion': ['info', 'Verify the result of these operations. The test passes without checking it.'],
};
const settingAdvice = {
  retries: 'Check the tests that need this many retries. Retries can hide unstable tests.',
  workers: 'Tests run one at a time. Check whether they can run in parallel.',
  timeout: 'Check whether the tests need this time limit. A test that hangs delays the result.',
  forbidOnly: 'Set forbidOnly in CI, so that a focused test cannot exclude other tests.',
  trace: 'Record a trace of failures, for example with retain-on-failure.',
};
const unreadSetting = 'This setting could not be read. Check it in the configuration.';
function describe(scan, version) {
  const findings = scan.findings.map(item => {
    const [severity, advice] = rules[item.rule];
    return { ...item, severity, advice };
  });
  // The review of the settings is advice and does not change the totals.
  const settings = scan.settings?.map(item => ({ ...item, advice: item.state === 'review' ? settingAdvice[item.setting] : unreadSetting }));
  const totals = { error: 0, warning: 0, info: 0 };
  for (const f of findings) totals[f.severity]++;
  const { runtime: r } = scan;
  if (r) {
    totals.error += r.failed + r.runnerErrors;
    totals.warning += r.flaky;
  }
  totals.warning += scan.warnings.length;
  return { schemaVersion: 1, version, ...scan, findings, ...(settings ? { settings } : {}), totals };
}

const place = item => [item.file, item.line, item.column].filter(Boolean).join(':');
const ruleName = item => item.rule + (item.ms == null ? '' : ' (' + item.ms + ' ms)');
const seconds = n => n == null ? 'unknown' : (n / 1000).toFixed(2) + ' s';
const plural = (n, name) => n + " " + name + (n === 1 ? "" : "s");
const summary = d => `${plural(d.files, 'test file')} · ${d.importedFiles ? plural(d.importedFiles, 'imported file') + ' · ' : ''}${plural(d.declarations, 'static test declaration')} · ${plural(d.configs.length, 'config')}`;
const totalLine = d => `${plural(d.totals.error, 'error')} · ${plural(d.totals.warning, 'warning')} · ${plural(d.totals.info, 'note')}`;
const runtimeLine = r => `${r.tests} tests · ${r.passed} expected · ${r.failed} unexpected · ${r.flaky} flaky · ${r.skipped} skipped · ${r.retries} retries · ${r.runnerErrors} runner errors · ${seconds(r.wallMs)} elapsed`;
const retryCount = n => n + (n === 1 ? ' retry' : ' retries');
const hint = 'No run measured. To include timings, run Playwright with --reporter=json and pass --input results.json.';
const scope = 'Static counts describe source locations, not executions. Loops, projects and helpers can change the totals.';

const baselineCount = item => item.count + ' found, ' + item.known + ' in the baseline';
const outdatedLine = n => (n === 1 ? '1 baseline entry exceeds' : n + ' baseline entries exceed') +
  ' the current findings. Use --update-baseline to update the file.';

function baselineLines(b) {
  const lines = ['Baseline · ' + b.file];
  for (const item of b.increased.slice(0, 5))
    lines.push('  ' + item.file + '  ' + (item.rule ?? item.reason) + '  ' + baselineCount(item));
  if (b.increased.length > 5) lines.push('  +' + (b.increased.length - 5) + ' more. Use --json or --out for all entries.');
  if (b.outdated) lines.push('  ' + outdatedLine(b.outdated));
  return lines;
}

const settingValue = item => item.setting + ': ' + (item.values.length ? item.values.join(' or ') : 'not set') +
  (item.conditional ? ' (conditional)' : '');
const settingLines = settings => ['Configuration review', ...settings.map(item =>
  plain(`  [${item.state}] ${place(item)}  ${settingValue(item)}  ${item.advice}`))];

// Lists the first entries and the number of the others.
const firstLines = (items, line, name) => [...items.slice(0, 5).map(item => '  ' + line(item)),
  ...(items.length > 5 ? ['  +' + (items.length - 5) + ' more. Use --json or --out for all ' + name + '.'] : [])];
const relatedCounts = item => `${plural(item.tests, 'test')}, ${item.failed} failed, ${item.flaky} flaky`;
const relatedNotice = 'A finding and a failure in the same test can have different causes.';
const unmatchedLine = n => (n === 1 ? '1 recorded test' : n + ' recorded tests') + ' could not be matched to the source.';

function relatedLines({ items, unmatched }) {
  const lines = !items.length ? [] : ['Findings in recorded tests', ...firstLines(items, item => place(item) + '  ' + item.rule + '  ' +
    relatedCounts(item) + (item.waitMs == null ? '' : ', ' + seconds(item.waitMs) + ' waited'), 'findings'), relatedNotice];
  return unmatched ? [...lines, unmatchedLine(unmatched)] : lines;
}

const historyTitle = h => 'Comparison with ' + plural(h.runs, 'earlier run');
const historyCounts = h => plural(h.tests, 'test') + ' compared · ' + h.notCompared + ' not compared';
const unknownSlower = 'Slower tests: not determined. At least 5 earlier passing runs are needed.';
const percent = rate => Math.round(rate * 100) + '%';
const rates = t => t.failureRate == null ? 'rate not determined' : percent(t.failureRate) + ' failed · ' + percent(t.flakyRate) + ' flaky';
const failureLists = [['new', 'New failures'], ['continuing', 'Continuing failures'], ['undetermined', 'Failures without an earlier result']];
const failedRuns = t => t.state === 'continuing' ? plural(t.runs, 'failed run') + ' in a row' : '';

function historyLines(h) {
  const lines = [historyTitle(h)];
  for (const [state, title] of failureLists) {
    const failures = h.failures.filter(t => t.state === state);
    if (failures.length) lines.push(title, ...firstLines(failures, t =>
      [place(t), t.project, t.symptom, failedRuns(t)].filter(Boolean).join('  '), 'failures'));
  }
  if (h.unstable.length) lines.push('Unstable tests', ...firstLines(h.unstable, t =>
    [place(t), t.project, `${t.failed} failed and ${t.flaky} flaky of ${plural(t.observed, 'run')}`, rates(t)].join('  '), 'unstable tests'));
  if (!h.slower) lines.push(unknownSlower);
  else if (h.slower.length) lines.push('Slower tests', ...firstLines(h.slower, t =>
    [seconds(t.durationMs), 'median ' + seconds(t.medianMs), place(t), t.project].join('  '), 'slower tests'));
  return lines;
}

const diffTitle = d => 'Findings on changed lines · ' + d.file;
const diffLines = d => [diffTitle(d), totalLine(d), ...firstLines(d.findings, f => [place(f), f.rule, f.advice].join('  '), 'findings')];

// GitHub shows ten annotations of each kind for one step.
function annotations(findings) {
  const value = text => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  const property = text => value(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
  return [['error', 'error'], ['warning', 'warning'], ['info', 'notice']].flatMap(([severity, command]) =>
    findings.filter(f => f.severity === severity).slice(0, 10).map(f => `::${command} file=${property(f.file)},line=${f.line},` +
      `col=${f.column},title=${property('E2E Audit ' + f.rule)}::${value(f.advice)}`));
}

const layerNotice = 'Advisory only. No tests are skipped or changed automatically.';
const noLayers = 'No supported assertions found in the scanned test source.';
const layerSummary = l => plural(l.rows.length, 'assertion') + ' · ' + (l.mode === 'preview'
  ? 'Offline preview · local rules only · no API calls'
  : 'OpenAI Decisions · ' + l.model + ' · ' + plural(l.requests, 'request'));
const decision = row => row.layer + (row.confidence == null ? '' : ' · confidence ' + row.confidence.toFixed(2));
const evidence = row => [row.matcher, ...row.signals].join(' · ');
const plain = text => text.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, ' ');

function layerLines(l) {
  const lines = ['Test layers · ' + layerSummary(l), layerNotice];
  if (!l.rows.length) lines.push(noLayers);
  for (const row of l.rows.slice(0, 5)) {
    lines.push(`[${decision(row)}] ${place(row)}`, '  Evidence  ' + evidence(row),
      '  Why       ' + row.reason, '  Next      ' + row.task, '  Example   ' + row.example);
  }
  if (l.rows.length > 5) lines.push('  +' + (l.rows.length - 5) + ' more. Use --json or --out for all assertions.');
  return lines.map(plain);
}

function terminal(d) {
  const lines = ['E2E Audit ' + d.version, summary(d), totalLine(d)];
  if (d.baseline) lines.push('Not in the baseline: ' + totalLine(d.baseline));
  lines.push('');
  for (const [id, [severity, advice]] of Object.entries(rules)) {
    const matches = d.findings.filter(f => f.rule === id);
    if (!matches.length) continue;
    lines.push(`[${severity}] ${id} × ${matches.length}  ${advice}`);
    for (const item of matches.slice(0, 5))
      lines.push('  ' + place(item) + (item.ms == null ? '' : '  ' + item.ms + ' ms'));
    if (matches.length > 5) lines.push('  +' + (matches.length - 5) + ' more. Use --json or --out for all locations.');
  }
  if (d.files && !d.findings.length) lines.push('No static rule matches.');
  for (const w of d.warnings) lines.push('[warning] ' + w.file + '  ' + w.reason);
  lines.push(scope, '');
  if (d.settings?.length) lines.push(...settingLines(d.settings), '');
  if (d.baseline) lines.push(...baselineLines(d.baseline), '');
  if (d.diff) lines.push(...diffLines(d.diff), '');
  const r = d.runtime;
  if (!r) lines.push(hint);
  else {
    lines.push('Recorded run · ' + d.report, runtimeLine(r));
    for (const g of r.groups.slice(0, 5)) lines.push('  ' + g.symptom + ' × ' + g.count + '  ' + g.locations[0]);
    if (r.groups.length > 5) lines.push('  More groups in --json or --out.');
    if (r.flakyTests.length) lines.push('Flaky tests');
    for (const t of r.flakyTests.slice(0, 5)) lines.push('  ' + [retryCount(t.retries), place(t), t.project, t.symptom].join('  '));
    if (r.flakyTests.length > 5) lines.push('  +' + (r.flakyTests.length - 5) + ' more. Use --json or --out for all flaky tests.');
    if (r.slowest.length) lines.push('Slowest tests (including retries)');
    for (const t of r.slowest) lines.push('  ' + seconds(t.durationMs) + '  ' + place(t) + '  ' + t.project);
    if (d.related) lines.push(...relatedLines(d.related));
  }
  if (d.history) lines.push('', ...historyLines(d.history));
  if (d.layers) lines.push('', ...layerLines(d.layers));
  return lines.join('\n');
}

const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
function table(headers, rows) {
  if (!rows.length) return '';
  return `<div class="scroll"><table><thead><tr>${headers.map(h => '<th>' + esc(h) + '</th>').join('')}</tr></thead>
    <tbody>${rows.map(row => '<tr>' + row.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`;
}
function baselineSection(b) {
  if (!b) return '';
  return `<section><h2>Baseline</h2><p>${esc(b.file)}</p><p>Not in the baseline: ${totalLine(b)}</p>
<p>Outdated entries: ${b.outdated}</p>
${table(['Level','Finding','Count','File'],b.increased.map(i=>[i.severity,i.rule ?? i.reason,baselineCount(i),i.file]))}</section>
`;
}
function settingSection(settings) {
  if (!settings?.length) return '';
  return `<section><h2>Configuration review</h2>
${table(['State','Setting','Location','Suggested check'],settings.map(i=>[i.state,settingValue(i),place(i),i.advice]))}</section>
`;
}
function diffSection(d) {
  if (!d) return '';
  return `<section><h2>${esc(diffTitle(d))}</h2><p>${totalLine(d)}</p>
${table(['Level','Rule','Location','Suggested check'],d.findings.map(f=>[f.severity,ruleName(f),place(f),f.advice]))}</section>
`;
}
function relatedSection(related) {
  if (!related) return '';
  const { items, unmatched } = related;
  return `${items.length ? '<h3>Findings in recorded tests</h3><p>' + relatedNotice + '</p>' : ''}
${table(['Rule','Tests','Calls','Waited','Location'],items.map(i=>[i.rule,relatedCounts(i),i.calls ?? '-',i.waitMs == null ? '-' : seconds(i.waitMs),place(i)]))}
${unmatched ? '<p>' + unmatchedLine(unmatched) + '</p>' : ''}`;
}
function historySection(h) {
  if (!h) return '';
  const failures = failureLists.map(([state, title]) => [title, h.failures.filter(t => t.state === state)]).filter(([, items]) => items.length);
  return `<section><h2>${historyTitle(h)}</h2><p>${esc(h.directory)}</p><p>${historyCounts(h)}</p>
${failures.map(([title, items]) => '<h3>' + title + '</h3>' +
    table(['Failed runs in a row','Project','Symptom','Location'],items.map(t=>[t.runs,t.project,t.symptom,place(t)]))).join('')}
${h.unstable.length ? '<h3>Unstable tests</h3>' : ''}
${table(['Runs','Failed','Flaky','Rate','Project','Location'],h.unstable.map(t=>[t.observed,t.failed,t.flaky,rates(t),t.project,place(t)]))}
${!h.slower ? '<p>' + unknownSlower + '</p>' : h.slower.length ? '<h3>Slower tests</h3>' : ''}
${table(['Duration','Median','Project','Location'],(h.slower ?? []).map(t=>[seconds(t.durationMs),seconds(t.medianMs),t.project,place(t)]))}</section>
`;
}
function layerSection(l) {
  if (!l) return '';
  return `<section><h2>Test layers</h2><p>${esc(layerSummary(l))}</p><small>${layerNotice}</small>
${l.rows.length ? l.rows.map(row => `
<article><h3>${esc(decision(row))}</h3>
<p><code>${esc(place(row))}</code><br><small>Evidence · ${esc(evidence(row))}</small></p>
<p>${esc(row.reason)}</p><p><b>Next step</b> · ${esc(row.task)}</p>
<p><b>Example</b><br><code style="white-space:pre-wrap">${esc(row.example)}</code></p></article>`).join('')
    : '<p>' + noLayers + '</p>'}</section>`;
}
function html(d) {
  const r = d.runtime;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>E2E Audit | Playwright diagnostics</title><style>
*{box-sizing:border-box}body{margin:0;background:#f1f5f4;color:#173448;font:16px/1.6 system-ui,sans-serif}
main{max-width:1080px;margin:auto;padding:32px clamp(14px,4vw,50px)}header{border-bottom:2px solid;padding:0 0 12px;font-weight:750}
h1{font-size:clamp(26px,5vw,38px);letter-spacing:-.03em;line-height:1.2}h2{margin-top:0;font-size:21px}
section{background:white;border:1px solid #d5e2df;border-radius:12px;padding:clamp(14px,3vw,28px);margin:18px 0}
p{overflow-wrap:anywhere}strong{display:block;background:#daefe9;color:#075847;padding:12px;border-radius:8px}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;text-align:left;font-size:14px}
th{white-space:nowrap;background:#edf3f2}th,td{padding:10px;border-bottom:1px solid #dbe4e2;vertical-align:top}
td{overflow-wrap:anywhere;min-width:85px}td:last-child{min-width:190px}small{color:#486474}
</style></head><body><main><header>E2E Audit v${esc(d.version)}</header>
<h1>Playwright diagnostics</h1><strong>${totalLine(d)}</strong>
<section><h2>Source scan</h2><p>${summary(d)}</p><small>${scope}</small>
${d.configs.length ? '<p>Config files · ' + d.configs.map(esc).join(', ') + '</p>' : ''}
${table(['Scope warning','Details'],d.warnings.map(w=>[w.file,w.reason]))}</section>
${settingSection(d.settings)}${baselineSection(d.baseline)}${diffSection(d.diff)}<section><h2>Recorded run</h2>${!r ? '<p>'+hint+'</p>' : `<p>${esc(d.report)}</p><p>${runtimeLine(r)}</p>
${r.groups.length ? '<h3>Failure symptoms</h3><p>Similar symptoms can have different causes.</p>' : ''}
${table(['Symptom','Tests','Locations'],r.groups.map(g=>[g.symptom,g.count,g.locations.join(', ')]))}
${r.flakyTests.length ? '<h3>Flaky tests</h3>' : ''}
${table(['Retries','Project','Symptom','Location'],r.flakyTests.map(t=>[t.retries,t.project,t.symptom,place(t)]))}
${r.slowest.length ? '<h3>Slowest tests including retries</h3>' : ''}
${table(['Duration','Project','Location'],r.slowest.map(t=>[seconds(t.durationMs),t.project,place(t)]))}
${relatedSection(d.related)}`}</section>
${historySection(d.history)}<section><h2>Static findings · ${d.findings.length}</h2>
${table(['Level','Rule','Location','Suggested check'],d.findings.map(f=>[f.severity,ruleName(f),place(f),f.advice])) ||
  (d.files ? 'No static rule matches.' : 'No test files counted.')}</section>${layerSection(d.layers)}</main></body></html>`;
}

function checkFiles(dir, names) {
  let parent = dir;
  while (!fs.lstatSync(parent, { throwIfNoEntry: false }) && path.dirname(parent) !== parent) parent = path.dirname(parent);
  if (fs.realpathSync(parent) !== parent) throw Error('Output path must not traverse symbolic links.');
  for (const name of names) {
    const stat = fs.lstatSync(path.join(dir,name), { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Refusing to write through a link or special file.');
  }
}

// Every file is checked before the first one is written, so that a refusal changes no file.
function writeFiles(dir, output) {
  checkFiles(dir, output.map(([name]) => name));
  fs.mkdirSync(dir, { recursive: true });
  if (fs.realpathSync(dir) !== dir) throw Error('Output path must not traverse symbolic links.');
  for (const [name, content] of output) fs.writeFileSync(path.join(dir,name), content);
}

const checkOutput = dir => checkFiles(dir, ['e2e-audit.json', 'e2e-audit.html']);
function save(dir, data) {
  writeFiles(dir, [['e2e-audit.json', JSON.stringify(data, null, 2) + '\n'], ['e2e-audit.html', html(data)]]);
}
module.exports = { describe, terminal, html, annotations, checkOutput, save, writeFiles };
