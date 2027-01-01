# Requirements

This document defines the purpose, scope, required behavior, and supported
boundaries of E2E Audit. The structure that satisfies these requirements is
described in [BASIC_DESIGN.md](BASIC_DESIGN.md).

## Purpose

E2E Audit helps developers decide whether the results of a Playwright test suite
can be trusted. A test can pass without verifying anything, for example because
an `await` is missing or because the failure of an assertion is ignored. A test
can also pass or fail by chance, for example because it waits for a fixed time.

E2E Audit finds these weaknesses without running the tests. It gives a location
or a measurement as evidence for each finding, so that a developer can check the
finding before changing a test. When tests fail, it also shows which failure to
look at first.

A scan without findings does not prove that the tests verify the right behavior.

## Intended users

The intended users are developers who maintain Playwright tests. This includes
developers who let an AI agent write or change these tests. The agent uses the
same commands, output, and exit codes as a developer.

## Current scope

A new function belongs to the scope only when it helps a developer decide whether
the results of a test suite can be trusted. The timing analysis, the benchmark,
and the fault verification support this purpose. They show the cost of fixed
waits and repeated steps, and verify that a faster setup still detects faults.

The current scope contains these functions.

- Static diagnosis of Playwright test source and configuration files.
- Review of settings in the Playwright configuration.
- Summary of a Playwright JSON report.
- Connection of static findings with recorded tests, and comparison of a run
  with earlier runs.
- Selection of the findings on changed lines, and annotations for GitHub
  Actions.
- Suggestions for the test layer of each assertion.
- Timing analysis of a run recorded with the bundled reporter.
- Benchmark and fault verification of the bundled sample shop.
- A GitHub Actions workflow that checks this repository and runs the benchmark
  on request.

## Functional requirements

### Source scan

- Find the Playwright configuration and test files of a project directory
  without running them.
- Report fixed waits, focused tests, forced actions, waits for network idle,
  serial suites, and skipped tests with a file, a line, and a severity.
- Report missing `await` keywords, assertions whose failure is ignored,
  assertions on a value that is read only once, and tests that operate a page
  without verifying a result. Treat these findings in the same way as the other
  findings.
- Report such an ineffective check only when the assertion function and the page
  or locator can be identified, and leave out a test that calls a function which
  the scan cannot examine.
- Recognize Playwright tests in the selected test directories even when they use
  a custom test function or one that a package provides.
- Include the local files that the tests import, directly or through other
  files, without running them. Path aliases and workspace packages that provide
  test helpers are included.
- Warn when the selection of files is uncertain. In the selected test
  directories, or anywhere in a Playwright project without a configuration,
  never leave out a test file silently when it imports code and does not belong
  to another test runner.

### Configuration review

- Point at values of `retries`, `workers`, `timeout`, `forbidOnly`, and `trace`
  that can hide unstable tests, delay a result, or make a failure hard to
  examine.
- Read the values without running the configuration, and show a value that
  cannot be read as unknown.
- Present the result as advice that does not change severities or exit codes.

### Report summary

- Read a report given by the user, or find one automatically.
- Count outcomes and retries, group failures by symptom, and list the slowest
  tests.
- Show the location, the number of retries, and the symptom of each flaky test.
- Select no report when several are found automatically, and ask the user to
  choose one.

### Findings in recorded tests

- Show how the tests that contain a finding ended, and the measured time of a
  fixed wait when the report records it.
- Match a recorded test only with one declaration, and count the tests that
  cannot be matched instead of assigning them by a guess.
- Use the recorded result without running a test. Do not state that a finding
  caused a failure, and do not change severities or exit codes.

### Comparison with earlier runs

- Compare a report with earlier reports that the user provides, and show new and
  continuing failures, unstable tests, and slower tests.
- Show a rate or a slower duration only when there are enough runs, and show
  what could not be compared.
- Read the reports without running a test. Do not state the cause of a
  difference, and do not change severities or exit codes.

### Findings on changed lines

- Show the findings that are located on the lines which a unified diff adds.
- Print findings as GitHub Actions annotations when the user asks for it.
- Read the diff from a file without running Git or a test. Do not state that the
  change caused a failure, and do not change severities or exit codes.

### Baseline

- Record the current static findings and scope warnings in a file when the user
  asks for it.
- Apply the threshold of the exit code only to items that the file does not
  cover.
- Never cover failed tests, flaky tests, or runner errors.

### Test layer suggestions

- Suggest a unit test, an integration test, an end-to-end test, a split between
  layers, or a manual review for each supported assertion.
- Work offline with local rules, and use the OpenAI Decisions API only when the
  user selects it.
- Present the result as advice that does not change severities or exit codes.

### Timing analysis

- Record hooks and nested steps with a reporter that runs in the user's
  project.
- Report fixed waits, shared setup hooks, shared opening steps, slow tests, and
  the first failure.
- Accept a standard Playwright JSON report, and show what it does not record as
  not measured.

### Benchmark and fault verification

- Measure the `slow`, `lean`, and `fork` methods under the same conditions.
- Withhold the comparison when a run fails or is missing.
- Verify that each method passes without a fault and detects each injected
  fault.

### Continuous integration

- Check pull requests without running the full benchmark.
- Run the benchmark and the fault verification only on request.

### Output

- Print a summary to the terminal, and write JSON and HTML files.
- Refuse a repeated input option instead of ignoring one of the files.
- Return an exit code that a CI job can use.

## Non-functional requirements

### Environment

- Node.js 22 or newer and npm are required. Continuous integration uses only
  Node.js 22. This does not mean that a newer version is unsupported.
- The `e2e-audit` command has not been tested on Windows.
- The benchmark and the browser tests also need Chromium. They are intended for
  macOS and Linux and use a symbolic link to refer to the latest result.

### Isolation from the inspected project

- The source scan does not run the tests, configuration files, or modules of
  the inspected project.
- E2E Audit does not edit, skip, or reorder the tests of that project.

### Local operation

- By default, E2E Audit does not send anything to an external service.
- `--layers openai` is the only function that contacts an external service.

### Safe output

- The `e2e-audit` command does not write its reports or a baseline through
  symbolic links, hard links, or special files.
- HTML reports escape all external text and can be read offline.

### Handling of information

- The output of the `e2e-audit` command does not copy error messages, test
  titles, test IDs, or absolute paths.
- Only matcher names and signal labels describe an assertion in a request to
  OpenAI.
- Reports can contain file paths, project names, and step names. The documents
  tell users to review them before sharing.

## Out of scope

- Correcting or skipping tests automatically.
- Judging whether a change is safe or whether a test can be removed.
- Proving that the tests of a project verify the right behavior.
- Measuring the speed or cost of a real service or of a whole CI job.
