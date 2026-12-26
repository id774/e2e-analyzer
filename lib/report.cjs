const fs = require('node:fs');
const { methods, faults } = require('./measure.cjs');
const esc = s => String(s ?? '未計測').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const sec = n => Number.isFinite(n) ? (n / 1000).toFixed(3) + ' 秒' : '未計測';
const diff = d => !d ? '比較保留' : sec(d.ms) + '（' +
  (d.percent == null ? '率は算出不可' : d.percent.toFixed(1) + '%') + '）';
const place = s => [s.file, s.line, s.column].filter(Boolean).join(':') || '未計測';
const length = n => n == null ? '未計測' : n + ' 回';

function table(headers, rows) {
  return `<div class="scroll"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function comparison(run) {
  const { options, ok, times, primary, waitRemoval } = run;
  const max = Math.max(1, ...methods.map(m => times[m].median));
  return `<section><h2>処理遅延 ${esc(options.latencyMs)} ms　·　${options.runs === 1 ? '単発の参考値' : '経過時間の中央値'}</h2>
    ${ok ? '' : '<p class="alert">失敗または欠測あり。成功分のみを参考表示し、短縮の判定を保留します。</p>'}
    ${methods.map(m => `<div class="bar ${m}"><b>${m}</b><div class="track"><div style="width:${(100 * times[m].median / max).toFixed(2)}%"></div></div>
      <strong>${sec(times[m].median)}</strong></div>`).join('')}
    <div class="effect"><b>lean → fork　追加の短縮</b><strong>${diff(primary)}</strong></div>
    <p>slow → lean　固定待ちの除去による短縮　${diff(waitRemoval)}。負の値は所要時間の増加です。</p>
    ${table(['方式', '有効回数', '最小', '中央値', '最大'], methods.map(m => {
      const t = times[m];
      return [m, t.n + ' / ' + options.runs, sec(t.min), sec(t.median), sec(t.max)];
    }))}
    </section>`;
}

function detection(run, same) {
  const status = (bug, method) => run.entries.find(e => e.bug === bug && e.method === method)?.outcome ?? '未実施';
  return `<section><h2>不具合の検出</h2>${!run ? '<p>故障試験は未実施です。</p>' : `
    ${same === false ? '<p class="alert">別条件での検証です。速度比較の品質保証には使えません。</p>' : ''}
    <p>${run.ok ? '✓ 正常対照と全15組の検出を確認' : '⚠ 正常対照または検出が不完全です'}</p>
    ${table(['故障と対象', '照合条件（期待 → 実際）', ...methods], [
      ['正常対照', '全12件', ...methods.map(m => status('none', m))],
      ...Object.entries(faults).map(([bug, [id, check, expected, actual]]) =>
        [bug + ' · ' + id, check + '　' + expected + ' → ' + actual, ...methods.map(m => status(bug, m))]),
      ['検出数', '仕込んだ5種類', ...methods.map(m => run.detected[m] + ' / 5')],
    ])}`}
    <p>ログインから注文まで連続して操作する範囲は slow と lean が 12/12、fork が C01 の 1/12 です。fork の準備は購入を含みません。検出率はこの5種類に限ります。</p></section>`;
}

function diagnosis(d) {
  if (!d) return '<p>診断データなし</p>';
  const { waits, firstFailure } = d;
  return `<p>${d.tests} 件 / 試行 ${d.attempts} 回 / スキップ ${d.skipped} 件 / リトライ ${d.retries} 回</p>
    ${firstFailure ? `<p class="alert">最初の失敗　${esc(firstFailure.project)} ${esc(firstFailure.title)}　${esc(firstFailure.message)}</p>` : ''}
    ${table(['Playwright 経過', 'テスト合計', '準備', '本体', '固定待ち'], [[d.wallMs, d.testMs, d.setupMs, d.bodyMs, d.waitMs].map(sec)])}
    <p>固定待ち　${length(waits.count)}　${waits.count && waits.configuredMs == null ? '' : `設定合計 ${sec(waits.configuredMs)}　`}実測 ${sec(waits.measuredMs)}</p>
    ${waits.locations.length ? table(['呼び出し位置', '実行回数', '1回の指定', '実測合計'], waits.locations.map(s =>
      [place(s), length(s.count), s.ms == null && s.measuredMs != null ? '実測平均 ' + sec(s.measuredMs / s.count) : sec(s.ms), sec(s.measuredMs)])) : ''}
    ${d.sharedHooks?.length ? table(['共通の前処理', 'プロジェクト', '件数', '待ちとfixtureを除く合計'],
      d.sharedHooks.map(h => [place(h), h.project, h.count, sec(h.durationMs)])) : ''}
    ${d.prefixes.length ? table(['共通の先頭操作', 'プロジェクト', '件数', '待ちを除く合計'],
      d.prefixes.map(p => [p.steps.join(' → '), p.project, p.count, sec(p.durationMs)])) : ''}
    ${d.findings.length ? table(['根拠', '推奨変更', '検証すべき副作用'], d.findings.map(f => [f.evidence, f.recommendation, f.risk])) : ''}
    <details><summary>遅いテストと操作別の内訳</summary>
    ${table(['プロジェクト', 'テスト', '試行合計'], d.slowest.map(s => [s.project, s.title, sec(s.durationMs)]))}
    ${table(['操作', '実行回数', '子操作と待ちを除く時間'], d.steps.map(s => [s.title, s.count, sec(s.durationMs)]))}
    </details>`;
}

function conditions(run) {
  const { options: o, environment: e } = run;
  return `<p><b>${esc(o.mode)} · ${esc(o.latencyMs)} ms</b>　${esc(o.workers)} worker　予熱 ${o.mode === 'faults' ? 'なし' : esc(o.warmup) + ' 回'}<br>
    ${esc(e.os)} / ${esc(e.cpu)} × ${esc(e.cpus)} / Node ${esc(e.node)} / Playwright ${esc(e.playwright)} / Chromium ${esc(e.browser)}
    <br><code>${esc(run.id)} · SHA-256 ${esc(e.code)}</code></p>`;
}

function render(data) {
  const { benchmark, zero, validation, sameConditions, diagnosis: single } = data;
  const runs = [benchmark, zero, validation].filter(Boolean);
  const base = benchmark ?? zero;
  const examples = methods.map(m => base?.entries.find(e => e.method === m && e.stage === 'sample')).filter(Boolean);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>E2E Analyzer | 実行診断</title><style>${fs.readFileSync(require.resolve('./report.css'), 'utf8')}</style></head>
    <body><main><header><b>E2E Analyzer</b><span>PLAYWRIGHT　/　実行診断</span></header>
    <h1>${single ? 'テストの時間分析' : base ? '購入テストの実行時間' : '故障試験の結果'}</h1>
    ${single ? `<section>${diagnosis(single)}</section>` : `
    ${base ? comparison(base) : ''}${detection(validation, sameConditions)}
    ${benchmark && zero ? comparison(zero) : ''}
    ${examples.length ? `<section><h2>原因と該当箇所</h2><p>本計測の第1ラウンドを表示しています。</p>
    ${examples.map(e => `<h3>${esc(e.method)}</h3>${diagnosis(e.diagnosis)}`).join('')}</section>` : ''}
    <section><h2>条件と制約</h2>${runs.map(conditions).join('')}
    <p>経過時間にはプロセス・ブラウザ・サーバーの起動と終了、保存・復元を含みます。リトライとトレースは無効です。準備・本体は記録されたステップから固定待ちを除いた値です。後処理などがあり、合計は経過時間とは一致しません。</p>
    <p>fork はローカルサーバーのメモリ内の会員状態だけを複製します。ブラウザ履歴、期限切れ、画面遷移の不具合を見逃す可能性があるため、全経路の lean も継続してください。</p>
    <p>少数標本のローカル実験です。実サービスの速度や費用には換算できません。GitHub Actions のジョブ全体、キュー、Runner 準備、依存取得、ビルドは未計測です。</p></section>
    <section><h2>各回の生データ</h2>${runs.map(r => `<h3>${esc(r.options.mode)} · ${esc(r.options.latencyMs)} ms</h3>
      ${table(['順', '区分', '方式', '経過', '終了', '判定', '原本（実行別）'], r.entries.map((e, i) =>
      [i + 1, e.round ? e.stage + ' ' + e.round : e.bug, e.method, sec(e.elapsedMs), e.exitCode, e.outcome, e.report]))}
      ${r.entries.filter(e => e.outcome === '実行エラー').map(e => `<p class="alert">${esc(e.report)}　${esc(e.error ?? e.diagnosis?.firstFailure?.message ?? '実行条件またはケースを確認してください')}</p>`).join('')}`).join('')}</section>`}
    </main></body></html>`;
}

function terminal(data) {
  if (data.diagnosis) return console.log(JSON.stringify(data.diagnosis, null, 2));
  for (const run of [data.benchmark, data.zero].filter(Boolean)) {
    console.log(run.options.latencyMs + 'ms', run.options.runs === 1 ? '単発の参考値' : '中央値', run.ok ? '正常' : '比較保留');
    for (const m of methods) console.log(m, sec(run.times[m].median), 'n=' + run.times[m].n);
    console.log('lean → fork', diff(run.primary), '/ slow → lean', diff(run.waitRemoval));
  }
  if (data.sameConditions === false) console.log('故障検証は別条件');
  console.log('故障検証', data.validation?.detected ?? '未実施', data.validation ? (data.validation.ok ? '合格' : '不合格') : '');
}
module.exports = { render, terminal };
