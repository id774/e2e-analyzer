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
| `lib/scan.cjs` | Parses the options of the command, runs the scan, and sets the exit code |
| `lib/baseline.cjs` | Reads and writes a baseline and compares it with the current findings |
| `lib/project.cjs` | Selects configuration, test, imported, and report files and combines their findings |
| `lib/resolve.cjs` | Finds the file that an import refers to, including path aliases and workspace packages |
| `lib/inspect-source.cjs` | Parses source files, recognizes tests, applies the static rules, and collects assertion evidence |
| `lib/inspect-results.cjs` | Summarizes a Playwright JSON report and selects the error that represents a failure |
| `lib/layers.cjs` | Suggests a test layer for each assertion |
| `lib/scan-report.cjs` | Assigns severities and writes the terminal, JSON, and HTML output of the command |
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
       -> lib/inspect-source.cjs   findings, assertion evidence
       -> lib/inspect-results.cjs  summary of the JSON report
  -> lib/scan-report.cjs      severities and totals
  -> lib/baseline.cjs         only with --baseline
  -> lib/layers.cjs           only with --layers
  -> terminal, e2e-analyzer.json, e2e-analyzer.html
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
  `baseline`, `project`, `resolve`, `inspect-source`, `inspect-results`, and
  `layers`. They do not depend on the timing or benchmark modules, so the npm
  package contains only these eight.
- `lib/analyze.cjs` uses `lib/inspect-results.cjs` to select the error that
  represents a failure. Both entry points therefore describe a timeout in the
  same way.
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
- A baseline does not change severities or totals, and it does not hide a
  finding. It changes only which items are compared with the threshold.
- A benchmark run is judged from its raw report each time results are combined.
  The stored summary is not reused as evidence.
