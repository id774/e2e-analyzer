# Configuration

This document defines the command options, environment variables, default
values, and exit codes of E2E Analyzer. Instructions for typical tasks are in
the [user guide](USER_GUIDE.md).

## The e2e-analyzer command

```text
node bin/e2e-analyzer.cjs [directory] [options]
```

| Argument or option | Default | Meaning |
|---|---|---|
| `directory` | Working directory | Project directory to scan. Only one directory is accepted |
| `--input FILE` | None | Playwright JSON report to analyze in addition to the source |
| `--no-report` | Off | Disable automatic report discovery |
| `--out DIR` | None | Write `e2e-analyzer.html` and `e2e-analyzer.json` to this directory and replace existing files with those names |
| `--layers MODE` | None | Suggest test layers with `preview` or `openai` |
| `--history DIR` | None | Compare the report with the earlier Playwright JSON reports in this directory |
| `--diff FILE` | None | Show the findings on the lines that this unified diff adds |
| `--baseline FILE` | None | Apply `--fail-on` only to findings that are not in this file |
| `--update-baseline` | Off | Write the current findings to the `--baseline` file and replace an existing file |
| `--annotate` | Off | Print the findings as GitHub Actions annotations after the ordinary output |
| `--json` | Off | Print the complete JSON summary to standard output |
| `--fail-on LEVEL` | `none` | Threshold for exit code 1: `none`, `error`, or `warning` |
| `-h`, `--help` | | Show the help text |
| `-v`, `--version` | | Show the version |

Paths are relative to the working directory. The files that the command selects
are described in [DETAILED_DESIGN.md](DETAILED_DESIGN.md#file-selection).

These rules apply to combinations of options.

- `--input` and `--no-report` cannot be combined.
- `--update-baseline` requires `--baseline`.
- `--history` needs one report of the current run, which `--input` selects or
  the scan finds automatically. It cannot be combined with `--no-report`.
- `--annotate` and `--json` cannot be combined.
- `--input`, `--baseline`, `--history`, and `--diff` can each be given only
  once. When `--out`, `--layers`, or `--fail-on` is repeated, the last value is
  used.

`--history`, `--diff`, and `--annotate` do not change the exit code of a valid
scan. The format of a diff and the contents of a history directory are described
in [Findings on changed lines](DETAILED_DESIGN.md#findings-on-changed-lines) and
[Comparison with earlier runs](DETAILED_DESIGN.md#comparison-with-earlier-runs).

### Exit codes

| Code | Meaning |
|---|---|
| 0 | The scan was completed, and the threshold was not reached |
| 1 | The scan was completed, and there are findings at the selected threshold |
| 2 | The input or usage is invalid, the parser is not installed, or the result could not be produced or written |

With `--fail-on error`, errors reach the threshold. With `--fail-on warning`,
errors and warnings reach it. Failed tests, runner errors, flaky tests, and
scope warnings are included as described in
[DETAILED_DESIGN.md](DETAILED_DESIGN.md#static-rules). With `--baseline`, only
the items that the [baseline](DETAILED_DESIGN.md#baseline) does not cover are
compared with the threshold.

## The cli.cjs commands

`cli.cjs` is available only in a clone of this repository.

### analyze

```text
node cli.cjs analyze --input <dir|report.json> --out <dir>
```

| Option | Default | Meaning |
|---|---|---|
| `--input` | Required | Report file, or the directory of a benchmark run such as `artifacts/latest` |
| `--out` | `artifacts/diagnosis` | Output directory for `summary.json` and `index.html` |

`--input` can be given only once.

### demo, bench, and faults

Run these commands in the root directory of the clone.

| Option | Range | Default | Accepted by |
|---|---|---|---|
| `--warmup` | 0 to 100 | 1 | `bench` |
| `--runs` | 1 to 100 | 5 | `bench` |
| `--workers` | 1 to 12 | 1 | `demo`, `bench`, `faults` |
| `--latency-ms` | 0 to 2000 | `LATENCY_MS`, or 120 if it is not set | `demo`, `bench`, `faults` |

All values are integers. `demo` and `faults` always use a warm-up of 0 and one
run.

### npm scripts

The npm scripts run the same commands. Put options after `--`.

| Script | Command |
|---|---|
| `npm run analyze` | `node cli.cjs analyze` |
| `npm run demo` | `node cli.cjs demo` |
| `npm run bench` | `node cli.cjs bench` |
| `npm run verify:faults` | `node cli.cjs faults` |

### Exit codes

| Code | Meaning |
|---|---|
| 0 | The analysis was written, or all runs of the command succeeded |
| 1 | The usage or input is invalid, or a run failed, is missing, or did not detect its fault |

`analyze` returns 0 when the report was analyzed, even if the recorded tests
failed.

## Reporter

Add `lib/reporter.cjs` to the reporters of the inspected project, either with
the `--reporter` option of Playwright or in its configuration file.

```js
reporter: [
  ['list'],
  ['/path/to/e2e-analyzer/lib/reporter.cjs', { outputFile: 'out/report.json' }],
],
```

The output path is selected in this order.

1. The environment variable `E2E_ANALYZER_REPORT`.
2. The reporter option `outputFile`.
3. `analyzer-report.json` in the working directory.

Missing directories in the path are created, and an existing file is replaced.

## Environment variables

| Variable | Used by | Meaning |
|---|---|---|
| `E2E_ANALYZER_REPORT` | Reporter, bundled Playwright configuration | Output path of the reporter. The bundled configuration uses the reporter only when this variable is set |
| `BUG` | Sample shop | Fault to inject: `none` (default), `coupon`, `shipping`, `decline`, `duplicate`, or `cart` |
| `LATENCY_MS` | Sample shop, `demo`, `bench`, `faults` | Delay in milliseconds for each login, cart, address, and order request. The default is 120 |
| `PORT` | `node app/server.cjs` | Port of the sample shop when it is started directly. The default is 4173 |
| `OPENAI_API_KEY` | `--layers openai` | API key for the OpenAI Decisions API |
| `GITHUB_STEP_SUMMARY` | `lib/ci.cjs` | File that receives the job summary. GitHub Actions sets it |
| `GITHUB_WORKSPACE` | `--annotate` | Directory to which the paths in annotations are relative. GitHub Actions sets it. The default is the working directory |

The `demo`, `bench`, and `faults` commands set `E2E_ANALYZER_REPORT`, `BUG`,
and `LATENCY_MS` for each run themselves. Setting `BUG` or
`E2E_ANALYZER_REPORT` has no effect on them.
