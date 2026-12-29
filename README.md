# E2E Analyzer

E2E Analyzer is a local diagnostic tool for Playwright end-to-end tests. It
reads test source and recorded results, points at the places that make a suite
slow or fragile, and shows the failure to look at first, together with the
evidence for each finding.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Limitations](#limitations)
- [Tests](#tests)
- [Repository structure](#repository-structure)
- [Documents](#documents)
- [Primary Branch](#primary-branch)
- [License](#license)

## Overview

There are two ways to diagnose a suite.

- The **`e2e-analyzer` command** reads test source and, when one is available, a
  Playwright JSON report. It does not run the tests.
- The **timing analysis** measures hooks and individual operations. You run your
  tests with the reporter in [`lib/reporter.cjs`](lib/reporter.cjs) and pass the
  recorded file to `cli.cjs analyze`.

The npm package contains only the `e2e-analyzer` command. The reporter and
`cli.cjs analyze` are used from a clone of this repository, and they do not need
`npm ci`.

Neither way edits, skips, or reorders your tests.

The repository also contains a small checkout benchmark. It measures how much
time fixed waits and repeated steps take in a fictional shop, and it verifies
that a faster setup still detects injected faults.

This repository is a fork of `ma-eguchi/e2e-analyzer`. The `e2e-analyzer`
package on npm is published from that repository, not from this one.

## Features

The source scan reports the file and line of each of these patterns. It reads
the test files and the local files that they import, such as page objects.

| Rule | What it finds |
|---|---|
| `fixed-wait` | A call to `waitForTimeout` |
| `focused-test` | A test or suite marked with `.only` |
| `missing-await` | An assertion, an operation, or a `test.step` that is not awaited |
| `forced-action` | An action that uses `force: true` |
| `network-idle` | A wait for `networkidle` |
| `swallowed-assertion` | An assertion whose failure an error handler ignores |
| `one-shot-check` | An assertion on a value that is read from the page only once |
| `serial-suite` | A suite that is set to run serially |
| `skipped-test` | A test or suite that is declared as skipped |
| `no-assertion` | A test that operates a page without verifying a result |

The command also reviews the `retries`, `workers`, `timeout`, `forbidOnly`, and
`trace` settings of the Playwright configuration without running it.

With a Playwright JSON report, the command also groups failures that share a
symptom, shows where the flaky tests are, and lists the five slowest tests. It
shows how the tests that contain a finding ended, and how long a fixed wait took
when the report records it.

These options add further functions.

- With `--history`, the command compares the report with earlier runs and shows
  new failures, unstable tests, and slower tests.
- With `--diff`, it shows the findings on the lines that a change adds. With
  `--annotate`, it prints findings as GitHub Actions annotations.
- With `--baseline`, a CI job fails only when there are findings that are not
  recorded in a baseline file.
- With `--layers`, the command suggests whether each assertion belongs in a
  unit, integration, or end-to-end test.

The timing analysis finds the following from a recorded run.

| Finding | What it shows |
|---|---|
| Fixed waits | The call site, the number of calls, and the measured time |
| Shared setup hooks | The location of a `beforeEach` hook, the number of tests that ran it, and its time without waits and fixtures |
| Shared opening steps | The sequence of `test.step` names, the number of tests that share it, and its time without waits |
| Slow tests | The five slowest tests, including retries |

Each finding in the timing analysis comes with a recommended change and the side
effects to check before you make it.

## Requirements

- Node.js 22 or newer, and npm.
- Chromium, only for the bundled benchmark and browser tests.
- macOS or Linux for the benchmark. It uses a symbolic link to refer to the
  latest result.

## Installation

To use the version in this repository, clone it and install the parser that the
command needs.

```sh
git clone https://github.com/id774/e2e-analyzer.git
cd e2e-analyzer
npm ci --omit=dev
```

The [user guide](doc/USER_GUIDE.md#prepare-the-command) also explains how to
install this version in a project, use it on an offline computer, and run it in
GitHub Actions. The bundled benchmark and the browser tests need all
dependencies, which `npm ci` installs without the option.

`npx e2e-analyzer` runs the package published on npm from
`ma-eguchi/e2e-analyzer` instead of this version. The published version 0.1.0
does not include the corrections to the diagnosis in version 0.1.1, which are
listed in [doc/VERSIONS](doc/VERSIONS).

## Usage

### Scan a project

Run the command from the clone and pass the directory of the project that you
want to inspect.

```sh
node bin/e2e-analyzer.cjs ../my-app
```

If you already have a Playwright JSON report, pass it with `--input`. Use
`--out` to save the result as `e2e-analyzer.html` and `e2e-analyzer.json`.
Existing files with those names are replaced.

```sh
node bin/e2e-analyzer.cjs ../my-app --input ../my-app/results.json --out ../my-app/diagnosis
```

| Option | Effect |
|---|---|
| `--input FILE` | Analyze this Playwright JSON report in addition to the source |
| `--no-report` | Disable automatic report discovery |
| `--out DIR` | Write `e2e-analyzer.html` and `e2e-analyzer.json` |
| `--layers MODE` | Suggest test layers with `preview` (local rules) or `openai` (sends matcher and signal labels to OpenAI) |
| `--history DIR` | Compare the report with the earlier Playwright JSON reports in this directory |
| `--diff FILE` | Show the findings on the lines that this unified diff adds |
| `--baseline FILE` | Apply `--fail-on` only to findings that are not in this file |
| `--update-baseline` | Write the current findings to the `--baseline` file |
| `--annotate` | Print the findings as GitHub Actions annotations |
| `--json` | Print the complete JSON summary to standard output |
| `--fail-on LEVEL` | Select the threshold for exit code 1: `none` (default), `error`, or `warning` |
| `-h`, `--help` | Show the help text |
| `-v`, `--version` | Show the version |

Paths are relative to the working directory. The exit code is 0 when the scan is
completed, 1 when there are findings at the selected threshold, and 2 when the
input or usage is invalid. See [doc/CONFIGURATION.md](doc/CONFIGURATION.md) for
the details.

`--layers openai` is experimental. It uses `OPENAI_API_KEY`, sends only matcher
names and labels that classify the operations to OpenAI, and may incur charges.
It has been tested only with simulated responses. `--layers preview` and an
ordinary scan do not send anything to an external service.

### Measure hooks and operations

Run the tests of your project with the reporter, and then analyze the file that
it records. Run both commands in the directory of your project. This example
assumes that the clone is next to it.

```sh
npx playwright test --reporter=list,../e2e-analyzer/lib/reporter.cjs
node ../e2e-analyzer/cli.cjs analyze --input analyzer-report.json --out analyzer-result
```

Open `analyzer-result/index.html` in a browser. The same data is in
`analyzer-result/summary.json`.

### Use with an AI agent

An AI agent that writes or changes Playwright tests can run the command before
it reports that its work is complete. This finds problems that a passing test
run can hide, such as an ignored failure or a test that verifies nothing.
The [user guide](doc/USER_GUIDE.md#use-with-an-ai-agent) contains instructions
that you can give to the agent, and explains what the check cannot guarantee.

### Run the bundled benchmark

```sh
npm ci
npx playwright install chromium
npm run demo
```

The demo runs each of the three methods once and writes the result to
`index.html` and `summary.json` in `artifacts/latest`.

| Method | Setup of each test |
|---|---|
| `slow` | Operates the pages every time and adds a fixed wait after each shared operation |
| `lean` | Operates the pages every time and waits for the expected state |
| `fork` | Prepares the state once for each worker and restores a copy of it for every case except C01 |

The main comparison is between `lean` and `fork`. See the
[development guide](doc/DEVELOPMENT.md) for the full measurement and the fault
verification.

## Limitations

- Static findings show locations in the source, not how many times the code
  runs or how much time a change would save.
- Settings that are built dynamically, tests that a function in another file
  defines, and unusual path aliases cannot be followed completely. The command
  prints a warning when it detects that the selection of files is uncertain.
- `no-assertion` does not report a test that calls a function which the scan
  cannot examine, such as an imported function or a method of a page object,
  because that function can contain an assertion.
- The recorded result of a test that contains a finding does not show that the
  finding caused it.
- Failures with the same symptom can have different causes.
- The output contains file paths and project names. A file recorded by the
  reporter also keeps step names, which can include the values passed to `fill`.
  Review these files before you share or commit them.
- The analyzer does not judge whether a changed suite still detects defects.
- The benchmark is a local experiment with a small sample. Its results cannot be
  converted into the speed or cost of a real service.
- Benchmark results recorded with version 0.1.0 or earlier cannot be compared or
  analyzed again with this version.

## Tests

```sh
npm run check
npm run check:package
```

These commands test the analyzer and the contents of the npm package without a
browser. With all dependencies and Chromium installed, `npm run e2e` runs the
sample checkout tests and `npm run verify:faults` verifies that every method
detects the injected faults. The [development guide](doc/DEVELOPMENT.md)
explains when to use each command.

## Repository structure

```text
bin/                  Entry point of the e2e-analyzer command
lib/                  Analysis, measurement, reports, reporter, and fixtures
cli.cjs               Command line for timing analysis and benchmarks
app/                  Local sample shop
cases.cjs             Expected results of the sample cases
tests/                Playwright tests of the sample shop
checks/               Tests and checks of the analyzer itself
doc/                  Specifications, guides, policy, license, and history
.github/workflows/    Continuous integration
playwright.config.cjs Playwright configuration of the bundled sample
```

## Documents

| Document | Role |
|---|---|
| [doc/GETTING_STARTED.md](doc/GETTING_STARTED.md) | First steps from a clone to the demo report |
| [doc/USER_GUIDE.md](doc/USER_GUIDE.md) | Diagnosing your own project and reading the results |
| [doc/CONFIGURATION.md](doc/CONFIGURATION.md) | Options, environment variables, defaults, and exit codes |
| [doc/REQUIREMENTS.md](doc/REQUIREMENTS.md) | Purpose, scope, and required behavior |
| [doc/BASIC_DESIGN.md](doc/BASIC_DESIGN.md) | Components, data flow, and invariants |
| [doc/DETAILED_DESIGN.md](doc/DETAILED_DESIGN.md) | File selection, rules, verdicts, statistics, and output formats |
| [doc/DEVELOPMENT.md](doc/DEVELOPMENT.md) | Development setup, checks, and release records |
| [doc/POLICY.md](doc/POLICY.md) | Implementation and maintenance rules |
| [doc/LICENSE.md](doc/LICENSE.md) | License terms and copyright holders |
| [doc/VERSIONS](doc/VERSIONS) | Version history of the repository |

## Primary Branch

This repository uses `master` as its primary branch name.

The name is used solely as a technical identifier, following the long-standing
convention historically used by Git. It does not express or imply any
association with racism, slavery, discrimination, or any political or social
ideology.

## License

This repository is licensed under the
[MIT License](https://opensource.org/license/mit).
For full details, please refer to [doc/LICENSE.md](doc/LICENSE.md). See also
[LICENSE](LICENSE) for the complete license text.
