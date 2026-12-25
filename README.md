# E2E Doctor

Playwright の購入テストで、固定待ちと共通操作が占める時間を別々に計測します。ローカルの架空の注文だけを扱います。外部サービスや認証情報は不要です。

## 最短手順

Node.js 22 以上、npm、Chromium を使います。macOS と Linux を想定し、最新結果の参照にシンボリックリンクを使います。

```sh
npm ci
npx playwright install chromium
npm run check
npm run demo
```

Linux でシステム依存も必要な場合は `npx playwright install --with-deps chromium` を使います。デモの出力は [artifacts/latest/index.html](artifacts/latest/index.html) と同じ場所の `summary.json` です。HTML はオフラインで読めます。デモは各方式1回の参考値で、故障試験は未実施です。

## 実験台

`node app/server.cjs` で http://127.0.0.1:4173 を開けます。Ctrl+C で終了すると注文と保存状態は消えます。テストでは各ワーカー専用のランダムなポートが自動的に割り当てられます。

```sh
npx playwright test --list
npm run e2e
npx playwright test --project lean
BUG=coupon npx playwright test --project lean --grep ' C02$'
```

最後のコマンドは意図的に失敗します。`BUG` は `none`（既定）、`coupon`、`shipping`、`decline`、`duplicate`、`cart` から一つだけ選びます。`LATENCY_MS` はログイン、カート追加、配送先確定、注文の各 POST に加える時間で、既定は120です。期待値は [cases.cjs](cases.cjs) に固定しています。

## 診断と比較

```sh
npm run bench -- --warmup 1 --runs 5 --workers 1 --latency-ms 120
npm run bench -- --warmup 0 --runs 1 --workers 1 --latency-ms 0
npm run verify:faults
npm run doctor -- analyze --input artifacts/latest --out artifacts/diagnosis
```

| 方式 | 準備 | 連続して購入まで操作 |
|---|---|---|
| slow | 毎回 UI、共通の3操作後に各400ms待機 | 12件 |
| lean | 毎回 UI、表示状態と期待値を確認 | 12件 |
| fork | ワーカーごとに UI で準備。C01 は通し、残りは独立セッションに復元 | 1件 |

主比較は lean → fork です。slow → lean は意図的な固定待ち36回（指定合計14.4秒）を除く別の実験です。全方式で新規 BrowserContext と同一の購入・検査処理を使います。fork は配送先確定後のメモリ内の会員状態を複製します。DB、ブラウザのメモリや履歴、処理中の通信には対応しません。期限切れや画面間の引き継ぎに依存する問題を見逃し得るため、lean を全経路の対照として維持します。

各方式を新規プロセスで逐次実行し、本計測の先頭を slow、lean、fork と循環させます。親の単調時計でプロセス起動直前から終了までを測ります。ブラウザ、サーバー、保存と復元、後処理を含み、依存取得や比較レポート作成は除外します。予熱と故障試験も集計対象外です。短縮秒数は基準中央値から変更後中央値を引いた値で、短縮率はこれを基準中央値で割ります。失敗・欠測があると比較を保留します。

`verify:faults` は全方式で正常12件を確認し、故障ごとに新規プロセスで代表1件を実行します。ID、検査名、期待値、実測値、段階の全一致を要求します。対象成功は見逃し、無関係な失敗は実行エラーです。fork の cart は準備時に検出します。正常36件と故障15組の全てが揃うとコマンドが成功します。

実行別の `artifacts/<run-id>/` に条件と順序を含む `run.json`、`raw/`、関連する実行IDを示す `refs.json`、集計とHTMLが残ります。`latest` は最新の実行を指します。別条件の故障検証は区別して表示します。過去の結果は移動せず、比較をリセットするには `artifacts` を別名に変更してください。

## 既存スイートの読み取り専用診断

```sh
npm run doctor -- analyze --input report.json --out artifacts/diagnosis
```

Playwright JSON のスイート・試行・ステップをたどります。テストは再実行しません。業務操作はトップレベルの `test.step` 名で集計し、最後の操作を本体として除外します。名前の一致だけでは再利用の安全性は判断できません。標準 JSON で分からない API 呼び出しや位置は未計測となります。このデモでは専用 Reporter と待ち時間を明記したステップで補います。任意の外部入力は事前に匿名化してください。出力先の集計とHTMLは再生成時に置き換わります。

## GitHub Actions

PR では依存取得、ブラウザ不要の検査、Chromium の準備、lean 全件を実行します。Actions → E2E Doctor → Run workflow では120msの反復、0msの参考計測、故障検証を同じジョブで順番に実行します。集計 JSON と HTML だけを5日間保存します。ジョブ全体の時間や費用はこのベンチマークでは測れません。
