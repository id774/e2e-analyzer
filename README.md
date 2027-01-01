# E2E Audit

E2E Audit checks whether the results of your Playwright end-to-end tests can be
trusted. It reads test source and recorded results without running the tests. It
points at tests that can pass without verifying anything and at code that makes a
result unstable, together with the evidence for each finding.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Limitations](#limitations)
- [Tests](#tests)
- [Development](#development)
- [Repository structure](#repository-structure)
- [Documents](#documents)
- [Versioning](#versioning)
- [Primary Branch](#primary-branch)
- [License](#license)

## Overview

There are two ways to diagnose a suite.

- The **`e2e-audit` command** reads test source and, when one is available, a
  Playwright JSON report. It does not run the tests.
- The **timing analysis** supports the command. It measures hooks and individual
  operations. You run your tests with the reporter in
  [`lib/reporter.cjs`](lib/reporter.cjs) and pass the recorded file to
  `cli.cjs analyze`.

The npm package contains only the `e2e-audit` command. The reporter and
`cli.cjs analyze` are used from a clone of this repository, and they do not need
`npm ci`.

Neither way edits, skips, or reorders your tests.

The repository also contains a small checkout benchmark. It measures how much
time fixed waits and repeated steps take in a fictional shop, and it verifies
that a faster setup still detects injected faults.

E2E Audit is derived from version 0.1.0 of `ma-eguchi/e2e-analyzer` and is
developed independently.

## Features

The source scan reports the file and line of each of these patterns. It reads
the test files and the local files that they import, such as page objects.

These patterns can let a run pass although something was not verified.

| Rule | What it finds |
|---|---|
| `missing-await` | An assertion, an operation, or a `test.step` that is not awaited |
| `swallowed-assertion` | An assertion whose failure an error handler ignores |
| `no-assertion` | A test that operates a page without verifying a result |
| `forced-action` | An action that uses `force: true` |
| `focused-test` | A test or suite marked with `.only` |
| `skipped-test` | A test or suite that is declared as skipped |

These patterns can make a result depend on timing or on other tests.

| Rule | What it finds |
|---|---|
| `fixed-wait` | A call to `waitForTimeout` |
| `network-idle` | A wait for `networkidle` |
| `one-shot-check` | An assertion on a value that is read from the page only once |
| `serial-suite` | A suite that is set to run serially |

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

The `e2e-audit` command has not been tested on Windows.

## Installation

The released package is available as
[e2e-audit on npm](https://www.npmjs.com/package/e2e-audit). Install it in the
project that you want to inspect.

```sh
npm install --save-dev e2e-audit
npx --no -- e2e-audit .
```

The option `--no` prevents npm from downloading the package when it is not
installed in the project. [Getting Started](doc/GETTING_STARTED.md) shows the
result of a first scan and explains how to read it.

The timing analysis and the benchmark are not part of the npm package. To use
them, or to run the command without installing it in a project, clone this
repository and install the parser that the command needs.

```sh
git clone https://github.com/id774/e2e-audit.git
cd e2e-audit
npm ci --omit=dev
```

The [user guide](doc/USER_GUIDE.md#prepare-the-command) also explains how to
install a local package file, use the command on an offline computer, run it in
GitHub Actions, and update or remove it. The bundled benchmark and the browser
tests need all dependencies, which `npm ci` installs without the option.

## Usage

### Scan a project

These examples run the command from the clone and pass the directory of the
project that you want to inspect. When the command is installed from npm, run
`npx --no -- e2e-audit` in your project instead of `node bin/e2e-audit.cjs`, and
use paths that are relative to your project.

```sh
node bin/e2e-audit.cjs ../my-app
```

If you already have a Playwright JSON report, pass it with `--input`. Use
`--out` to save the result as `e2e-audit.html` and `e2e-audit.json`.
Existing files with those names are replaced.

```sh
node bin/e2e-audit.cjs ../my-app --input ../my-app/results.json --out ../my-app/diagnosis
```

| Option | Effect |
|---|---|
| `--input FILE` | Analyze this Playwright JSON report in addition to the source |
| `--no-report` | Disable automatic report discovery |
| `--out DIR` | Write `e2e-audit.html` and `e2e-audit.json` |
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
npx playwright test --reporter=list,../e2e-audit/lib/reporter.cjs
node ../e2e-audit/cli.cjs analyze --input e2e-audit-report.json --out e2e-audit-result
```

Open `e2e-audit-result/index.html` in a browser. The same data is in
`e2e-audit-result/summary.json`.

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

- A scan without findings does not prove that the tests verify the right
  behavior.
- `no-assertion` is a note, because the scan cannot always see how a test
  verifies its result. It does not change the exit code, even with
  `--fail-on warning`.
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
- E2E Audit does not judge whether a changed suite still detects defects.
- The benchmark is a local experiment with a small sample. Its results cannot be
  converted into the speed or cost of a real service.
- Benchmark results recorded with version 0.1.0 or earlier cannot be compared or
  analyzed again with this version.

## Tests

```sh
npm run check
npm run check:package
```

These commands test E2E Audit and the contents of the npm package without a
browser. With all dependencies and Chromium installed, `npm run e2e` runs the
sample checkout tests and `npm run verify:faults` verifies that every method
detects the injected faults. The [development guide](doc/DEVELOPMENT.md)
explains when to use each command.

## Development

To propose a change, follow these steps.

1. Read [doc/POLICY.md](doc/POLICY.md), which defines the rules for changes.
2. Fork the repository, and start a work branch from the current `master`.
3. Make the change, and update the documents that describe the changed behavior
   in the same commit.
4. Run the checks that the [development guide](doc/DEVELOPMENT.md) lists for
   your change.
5. Open a pull request to `master` of this repository.

- Repository: <https://github.com/id774/e2e-audit>
- npm: <https://www.npmjs.com/package/e2e-audit>

## Repository structure

```text
bin/                  Entry point of the e2e-audit command
lib/                  Analysis, measurement, reports, reporter, and fixtures
cli.cjs               Command line for timing analysis and benchmarks
app/                  Local sample shop
cases.cjs             Expected results of the sample cases
tests/                Playwright tests of the sample shop
checks/               Tests and checks of E2E Audit itself
doc/                  Specifications, guides, policy, license, and history
.github/workflows/    Continuous integration
playwright.config.cjs Playwright configuration of the bundled sample
```

## Documents

| Document | Role |
|---|---|
| [doc/GETTING_STARTED.md](doc/GETTING_STARTED.md) | First scan of your own project, and the bundled demo |
| [doc/USER_GUIDE.md](doc/USER_GUIDE.md) | Diagnosing your own project, reading the results, and solving problems |
| [doc/CONFIGURATION.md](doc/CONFIGURATION.md) | Options, environment variables, defaults, and exit codes |
| [doc/REQUIREMENTS.md](doc/REQUIREMENTS.md) | Purpose, scope, and required behavior |
| [doc/BASIC_DESIGN.md](doc/BASIC_DESIGN.md) | Components, data flow, and invariants |
| [doc/DETAILED_DESIGN.md](doc/DETAILED_DESIGN.md) | File selection, rules, verdicts, statistics, and output formats |
| [doc/DEVELOPMENT.md](doc/DEVELOPMENT.md) | Development setup, checks, and release records |
| [doc/RELEASING.md](doc/RELEASING.md) | For maintainers: building, verifying, and publishing the npm package |
| [doc/POLICY.md](doc/POLICY.md) | Implementation and maintenance rules |
| [doc/LICENSE.md](doc/LICENSE.md) | License terms and copyright holders |
| [doc/VERSIONS](doc/VERSIONS) | Version history of the repository |

## Versioning

The version number does not show whether a version is compatible with an earlier
one. Read the entries in [doc/VERSIONS](doc/VERSIONS) before you update, because
they describe the changes that can affect your CI jobs. The
[policy](doc/POLICY.md#216-backward-compatibility) lists the interfaces that
stay compatible.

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
