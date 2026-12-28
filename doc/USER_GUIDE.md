# User Guide

This guide explains how to diagnose your own Playwright project and how to read
the results. It assumes that you have cloned this repository and run `npm ci`,
as described in [GETTING_STARTED.md](GETTING_STARTED.md). All options and
default values are in [CONFIGURATION.md](CONFIGURATION.md).

In the examples, your project is in `my-app` next to the clone.

## Scan your project

Run the command in the clone.

```sh
node bin/e2e-analyzer.cjs ../my-app
```

The command reads the source and does not run your tests or configuration. If
it finds a Playwright JSON report in one of the usual places, it also
summarizes that report. Use `--no-report` to inspect only the source.

To make a CI job fail when there are findings, set a threshold.

```sh
node bin/e2e-analyzer.cjs ../my-app --no-report --fail-on error
```

## Read the findings

The first lines show the number of test files, static test declarations, and
configuration files, and the total number of errors, warnings, and notes. Each
rule then shows a suggestion and up to five locations. Use `--json` or `--out`
to see all of them.

| Finding | What to do |
|---|---|
| `focused-test` | Remove `.only` before merging, because it can exclude other tests |
| `fixed-wait` | Wait for a visible result or a specific response |
| `forced-action` | Find out why the normal checks before the action fail |
| `network-idle` | Assert the expected state of the page |
| `serial-suite` | Check for shared state before running the tests in parallel |
| `skipped-test` | Review the skipped coverage and decide when to restore it |

A scope warning means that the selection of files is uncertain, for example
because the configuration is built dynamically. Check whether the number of
files matches your suite.

A location is not a number of executions. A test in a loop or in several
projects is counted once in the source but can run many times.

## Add a JSON report

Create a report with the JSON reporter of Playwright, and pass it to the
command. Run the first command in your project and the second one in the clone.

```sh
npx playwright test --reporter=json > results.json
```

```sh
node bin/e2e-analyzer.cjs ../my-app --input ../my-app/results.json
```

The output then also contains the outcome of the recorded run, groups of
similar failures, and the five slowest tests including retries. Start with the
largest group of failures. Tests in one group share a symptom and a locator or
source position, but they can still have different causes.

The file recorded by the reporter of this repository can be used in the same
way.

## Save the result

```sh
node bin/e2e-analyzer.cjs ../my-app --out ../my-app/diagnosis
```

The command writes `e2e-analyzer.html` for reading and `e2e-analyzer.json` for
other programs. It replaces existing files with the same names. The path must
not contain a symbolic link.

## Get test layer suggestions

```sh
node bin/e2e-analyzer.cjs ../my-app --layers preview
```

The command suggests whether each assertion belongs in a unit, integration, or
end-to-end test. `split` recommends tests at a lower level together with one
representative browser path. `review` means that the evidence is not
sufficient.

`preview` uses local rules and does not send anything. `--layers openai` is
experimental. It requires `OPENAI_API_KEY`, sends matcher names and signal
labels to OpenAI, and may incur charges. It has been tested only with simulated
responses. The exact content of a request is described in
[DETAILED_DESIGN.md](DETAILED_DESIGN.md#test-layer-suggestions).

The suggestions are advice. Do not remove a test only because of a suggestion.

## Measure hooks and operations

The timing analysis needs a run recorded with the reporter of this repository.
Run both commands in your project. The reporter and `cli.cjs analyze` do not
need `npm ci` in the clone.

```sh
npx playwright test --reporter=list,../e2e-analyzer/lib/reporter.cjs
node ../e2e-analyzer/cli.cjs analyze --input analyzer-report.json --out analyzer-result
```

Open `analyzer-result/index.html`. The existing `index.html` and `summary.json`
in the output directory are replaced. The
[reporter section](CONFIGURATION.md#reporter) explains how to change the path
of the recorded file.

A standard Playwright JSON report can also be passed to `analyze`. It does not
contain API calls or hooks, so fixed waits and `beforeEach` hooks are shown as
not measured.

## Read the timing report

- **First failure** shows the failed attempt that ended earliest.
- **Setup** and **Body** show the time of recorded steps without fixed waits.
  They do not add up to the elapsed time, because other work is not included.
- **Fixed waits** shows each call site, how often it ran, and the measured
  time. Playwright does not record the configured time, so the report shows the
  measured average. The configured time appears only when a `test.step` name
  contains it, as in `waitForTimeout(400)`.
- **Shared setup hook** shows `beforeEach` hooks that ran for several tests. If
  the hook gives the same result each time, consider reusing the prepared
  state.
- **Shared opening steps** shows sequences of `test.step` names at the start of
  several tests. Matching names do not prove that the operations are the same.
- **Evidence**, **Recommended change**, and **Side effects to check** summarize
  each finding. Check the side effects before you change a test.
- **Slowest tests and time by operation** opens the detailed tables.

With parallel workers, the sum of the test durations differs from the elapsed
time.

## Review the files before sharing

- The output contains file paths and project names.
- `analyzer-report.json` keeps step names without changes. They can include
  values that a test passes to `fill`.
- The timing report contains test titles, step names, and the first line of the
  first failure message.

Do not commit or share these files until you have checked them.

## Limitations

- Settings that are built dynamically, unusual file names, and helpers in other
  files cannot be followed completely.
- The analyzer does not judge whether a changed test still detects defects.
  Check this yourself, for example by introducing a defect on purpose.
- Matching names or positions do not prove that a prepared state can be reused
  safely. Check that the inputs and the state are independent.

## Update to version 0.1.1

Version 0.1.1 changed the outcome values in `summary.json` and the status
values of the sample shop. Benchmark results recorded with version 0.1.0 or
earlier cannot be compared or analyzed again. If your clone has an `artifacts`
directory from an earlier version, move or delete it before you run a
benchmark.
