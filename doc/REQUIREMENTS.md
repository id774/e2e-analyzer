# Requirements

This document defines the purpose, scope, required behavior, and supported
boundaries of E2E Analyzer. The structure that satisfies these requirements is
described in [BASIC_DESIGN.md](BASIC_DESIGN.md).

## Purpose

E2E Analyzer helps developers find what makes a Playwright test suite slow or
fragile and which failure to look at first. It gives a location or a
measurement as evidence for each finding, so that a developer can check the
finding before changing a test.

## Intended users

The intended users are developers who maintain Playwright tests.

## Current scope

- Static diagnosis of Playwright test source and configuration files.
- Summary of a Playwright JSON report.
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
- Recognize Playwright tests in the selected test directories even when they use
  a custom test function or one that a package provides.
- Include the local files that the tests import, directly or through other
  files, without running them. Path aliases and workspace packages that provide
  test helpers are included.
- Warn when the selection of files is uncertain. In the selected test
  directories, or anywhere in a Playwright project without a configuration,
  never leave out a test file silently when it imports code and does not belong
  to another test runner.

### Report summary

- Read a report given by the user, or find one automatically.
- Count outcomes and retries, group failures by symptom, and list the slowest
  tests.
- Show the location, the number of retries, and the symptom of each flaky test.
- Select no report when several are found automatically, and ask the user to
  choose one.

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
- Return an exit code that a CI job can use.

## Non-functional requirements

### Environment

- Node.js 22 or newer and npm are required.
- The benchmark and the browser tests also need Chromium. They are intended for
  macOS and Linux and use a symbolic link to refer to the latest result.

### Isolation from the inspected project

- The source scan does not run the tests, configuration files, or modules of
  the inspected project.
- The analyzer does not edit, skip, or reorder the tests of that project.

### Local operation

- By default, the analyzer does not send anything to an external service.
- `--layers openai` is the only function that contacts an external service.

### Safe output

- The `e2e-analyzer` command does not write its reports or a baseline through
  symbolic links, hard links, or special files.
- HTML reports escape all external text and can be read offline.

### Handling of information

- The report summary does not copy error messages, test titles, or absolute
  paths.
- Only matcher names and signal labels describe an assertion in a request to
  OpenAI.
- Reports can contain file paths, project names, and step names. The documents
  tell users to review them before sharing.

## Out of scope

- Correcting or skipping tests automatically.
- Judging whether a change is safe or whether a test can be removed.
- Measuring the speed or cost of a real service or of a whole CI job.
- Publishing the npm package from this repository.
