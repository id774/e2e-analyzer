# Basic Design

This document defines the components of E2E Analyzer, their responsibilities,
the flow of data between them, and the invariants that hold across them. The
exact rules and formats are defined in
[DETAILED_DESIGN.md](DETAILED_DESIGN.md).

## Entry points

| Entry point | Use | Distribution |
|---|---|---|
| `bin/e2e-analyzer.cjs` | Scan of source and JSON reports without running tests | npm package and clone |
| `cli.cjs` | Timing analysis, demo, benchmark, and fault verification | Clone only |

The reporter in `lib/reporter.cjs` is not an entry point of its own. Playwright
loads it in the inspected project, and `cli.cjs analyze` reads the file that it
writes.

## Components

| Component | Responsibility |
|---|---|
| `bin/e2e-analyzer.cjs` | Passes the command line arguments to `lib/scan.cjs` and reports a missing parser |
| `lib/scan.cjs` | Parses and checks the options of the command, runs the scan, and sets the exit code |
| `lib/baseline.cjs` | Reads and writes a baseline and compares it with the current findings |
| `lib/history.cjs` | Reads the reports of earlier runs and compares them with the current run |
| `lib/diff.cjs` | Reads a unified diff and selects the findings on added lines |
| `lib/project.cjs` | Selects configuration, test, imported, and report files and combines their findings and settings |
| `lib/resolve.cjs` | Finds the file that an import refers to, including path aliases and workspace packages |
| `lib/inspect-source.cjs` | Parses source files, recognizes tests, applies the static rules, reads the reviewed settings, and collects assertion evidence |
| `lib/inspect-results.cjs` | Summarizes a Playwright JSON report, extracts its tests and fixed waits, and selects the error that represents a failure |
| `lib/relate.cjs` | Matches recorded tests and fixed waits with the static findings |
| `lib/layers.cjs` | Suggests a test layer for each assertion |
| `lib/scan-report.cjs` | Assigns severities and advice and writes the terminal, JSON, and HTML output and the annotations of the command |
| `cli.cjs` | Parses the arguments for timing analysis and benchmarks |
| `lib/reporter.cjs` | Records attempts, hooks, and nested steps in the inspected project |
| `lib/analyze.cjs` | Analyzes the timing of a recorded run |
| `lib/measure.cjs` | Plans benchmark and fault runs, starts each one, and records its conditions |
| `lib/results.cjs` | Judges each run and computes statistics |
| `lib/output.cjs` | Combines related runs, writes the results, and updates the latest reference |
| `lib/report.cjs`, `lib/report.css` | Render timing and benchmark results |
| `lib/ci.cjs` | Writes the GitHub Actions job summary and the files to upload |
| `lib/test.cjs` | Starts the sample shop for each Playwright worker |
| `app/server.cjs` | Serves the sample shop and injects faults and latency |
| `cases.cjs` | Holds the expected results of the twelve sample cases |
| `tests/checkout.spec.cjs` | Runs the sample cases with the three methods |
| `checks/` | Tests the analyzer, the package, and the documented benchmark sequence |

## Data flow

### Source scan

```text
project directory
  -> lib/project.cjs          select files
       -> lib/resolve.cjs          files that tests import
       -> lib/inspect-source.cjs   findings, settings, assertion evidence
       -> lib/inspect-results.cjs  summary and tests of the JSON report
       -> lib/relate.cjs           findings in recorded tests
  -> lib/scan-report.cjs      severities and totals
  -> lib/history.cjs          only with --history
  -> lib/diff.cjs             only with --diff
  -> lib/baseline.cjs         only with --baseline
  -> lib/layers.cjs           only with --layers
  -> terminal, annotations, e2e-analyzer.json, e2e-analyzer.html
```

### Timing analysis

```text
playwright test with lib/reporter.cjs
  -> analyzer-report.json
  -> cli.cjs analyze
       -> lib/output.cjs -> lib/analyze.cjs
                         -> lib/report.cjs
  -> summary.json, index.html
```

### Benchmark and fault verification

```text
cli.cjs demo | bench | faults
  -> lib/measure.cjs          one new process for each planned run
       -> playwright test -> tests/checkout.spec.cjs -> app/server.cjs
       -> raw/*.json, run.json
  -> lib/output.cjs           combine the runs in refs.json
       -> lib/results.cjs -> lib/analyze.cjs
       -> lib/report.cjs
  -> summary.json, index.html, artifacts/latest
```

## Direction of dependencies

- `bin/` and `cli.cjs` depend on `lib/`. No module in `lib/` depends on them.
- The modules behind the `e2e-analyzer` command are `scan`, `scan-report`,
  `baseline`, `history`, `diff`, `project`, `resolve`, `inspect-source`,
  `inspect-results`, `relate`, and `layers`. They do not depend on the timing or
  benchmark modules, so the npm package contains only these eleven.
- `lib/analyze.cjs` uses `lib/inspect-results.cjs` to select the error that
  represents a failure. Both entry points therefore describe a timeout in the
  same way.
- `lib/inspect-source.cjs` takes the names of the matchers from
  `lib/inspect-results.cjs`, so that both recognize the same assertions.
- `lib/reporter.cjs` depends only on Node.js, because it is loaded in another
  project. The modules that `cli.cjs analyze` loads do not need an installed
  package either.
- `lib/results.cjs` reads the case IDs in `cases.cjs`. The sample shop does not
  read `cases.cjs`.

## Invariants

- The source scan parses the files of the inspected project and never loads
  them as modules.
- A missing observation is recorded as `null` and stays distinct from a
  measured value of zero.
- A failed or missing run withholds the comparison of the methods.
- The expected results in `cases.cjs` are independent of the calculation in
  `app/server.cjs`.
- External text is escaped before it is written to HTML.
- Layer suggestions do not change severities, totals, or exit codes.
- The configuration review, the findings in recorded tests, the comparison with
  earlier runs, and the findings on changed lines do not change severities,
  totals, or exit codes. They do not state the cause of a failure.
- The scan starts no process. The user creates a diff with Git and passes it as
  a file.
- The ID that Playwright gives to a test is used only to match runs and does not
  appear in the output.
- A baseline does not change severities or totals, and it does not hide a
  finding. It changes only which items are compared with the threshold.
- A benchmark run is judged from its raw report each time results are combined.
  The stored summary is not reused as evidence.
