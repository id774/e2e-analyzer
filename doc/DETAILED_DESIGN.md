# Detailed Design

This document defines how E2E Analyzer selects files, applies its rules, judges
runs, computes statistics, and writes its output. Options, environment
variables, and default values are defined in
[CONFIGURATION.md](CONFIGURATION.md).

## File selection

### Directory walk

The scan walks the project directory and skips the following entries.

- Files and directories whose names start with a period.
- Symbolic links.
- Directories named `node_modules`, `vendor`, `dist`, `build`, `out`,
  `coverage`, `artifacts`, `playwright-report`, `test-results`, `blob-report`,
  `__snapshots__`, `target`, or `storybook-static`.
- Directories whose names end with `-snapshots`.

A directory that cannot be listed produces a scope warning.

### Names and size limits

| Kind | Name | Size limit |
|---|---|---|
| Configuration | `playwright.config.*` or `playwright.<name>.config.*` with the extension `js`, `cjs`, `mjs`, `ts`, `cts`, or `mts` | 2 MiB |
| Test source | A name whose last part before the extension is `spec`, `test`, or `e2e`, such as `cart.spec.ts`, `cart-test.js`, or `test.js`. The extensions are those above and their `x` forms, such as `tsx` | 2 MiB |
| Manifest | `package.json` | 2 MiB |
| Path settings | `tsconfig.json`, `jsconfig.json`, and the local files that they extend or reference | 2 MiB |
| JSON report | See [Report discovery](#report-discovery) | 64 MiB |

The names of configuration and test files are compared without regard to case.
Only regular files are read.

### Configuration files

A configuration file is parsed and never run. The scan follows literal values,
`const` declarations at the top level of the file, `defineConfig` calls,
`projects`, and spread objects. It reads these settings.

- `testDir`, both at the top level and in each project.
- `outputFile` of a `json` reporter.

The directories to scan are determined as follows.

- A literal `testDir` is resolved from the directory of the configuration file.
  An absolute path or a path outside the scanned directory is ignored with a
  scope warning. A directory that is missing, that the scan skips, or that is
  reached through a symbolic link also produces a scope warning.
- A project without `testDir` uses the directory of the configuration file when
  the configuration sets no `testDir` of its own.
- A configuration in which no literal `testDir` is found uses its own
  directory.
- A configuration that cannot be parsed also uses its own directory, with a
  scope warning.

A scope warning also states that the selection is approximate when the
configuration uses `testMatch`, `testIgnore`, a computed property name, a
`testDir` that is not a literal, or an exported value that is missing or cannot
be read statically. The patterns in `testMatch` and `testIgnore` are not
applied.

### Test files

A candidate below the directory of a configuration file is scanned only when it
is in one of the selected test directories. A candidate that has no
configuration file above it is always examined.

The scan then decides whether the file belongs to Playwright.

- A file that imports Vitest, Jest globals, Mocha, `node:test`, `bun:test`, Ava,
  Tap, Tape, uvu, QUnit, or Japa and has no Playwright import is ignored.
- A file is accepted when it imports Playwright or a local fixture that
  provides `test`.
- A file in a selected test directory is also accepted when it imports any code,
  unless it contains no recognized test and calls `describe` or `it` without
  importing or declaring that name. Such a file belongs to a runner with global
  functions and is ignored.
- Another file is accepted only when it contains a test declaration and is in a
  selected test directory or below a `package.json` that lists
  `@playwright/test` or `playwright` as a dependency.
- In a project without any configuration file, a file below such a
  `package.json` is also accepted when it imports any code, under the same
  condition as in a selected test directory.
- An accepted file with neither a test declaration nor a finding is not
  counted, but its imports are followed.

An accepted file that contains no recognized test and imports code produces a
scope warning when it is in a selected test directory or when the project has no
configuration file. A configuration states which files belong to Playwright, so
other files outside of its test directories produce no warning.

A file that cannot be read or parsed is skipped. It produces a scope warning
when its location indicates that it is a Playwright test.

### Test functions

A test declaration is a call of a Playwright test function. These functions are
recognized in every file.

- The name `test`, unless the file imports it from a module that is neither
  Playwright nor a local fixture.
- A function that is derived from a known one with `extend` or `mergeTests`,
  also through several calls.
- Another name that a variable declaration gives to a known function or to one
  of its members, as in `const { describe } = test`.

In a file that is in a selected test directory and imports no other test runner,
these imported functions are recognized too, because Playwright runs every test
file in that directory.

- A function that is exported or imported under the name `test`, from any local
  file or package.
- A function of any other name that is called outside of a test with a string or
  template as its first argument and a function as its last argument. The last
  argument can also be the name of a function that the file declares. The same
  applies to its members `only`, `skip`, `fixme`, `fail`, and `describe`, and to
  a function that is derived from it. A name that starts with `describe` is not
  treated as a test function.

`expect` is recognized under the same conditions as `test`.

### Imported files

The scan follows the imports of each accepted test file, and then the imports of
the files that it finds in this way. It recognizes `import` and `export`
declarations, `require` calls, and dynamic `import` calls whose path is a
literal string. Type-only imports are ignored. A query at the end of a path,
such as `?react`, is removed.

A path that starts with `./` or `../` is resolved in this order.

1. The path itself.
2. For a path that ends in `.js`, `.mjs`, `.cjs`, or `.jsx`, the matching
   TypeScript file.
3. The path with one of the extensions `ts`, `tsx`, `mts`, `cts`, `js`, `jsx`,
   `mjs`, and `cjs`.
4. An `index` file with one of these extensions in a directory of that name.

A path that leads only to a declaration file or to another kind of file, such as
JSON or CSS, is ignored. The size limit is the same as for test files.

Each file is examined once. A file that is already counted as a test file is not
examined again. All static rules apply to imported files with the same
severities. Test declarations in imported files are not counted, and layer
suggestions are not made for them. The files that a configuration file imports
are not followed.

An importing file produces one scope warning when at least one of its imports
cannot be followed.

- A relative path cannot be resolved.
- The path leads outside the scanned directory, into a directory that the scan
  skips, or through a symbolic link.
- An alias cannot be resolved as described below.

An imported file that cannot be read or parsed also produces a scope warning.

### Path aliases and packages

A path that does not start with `./` or `../` is looked up in this order.
Built-in modules of Node.js are never followed.

1. The `paths` and `baseUrl` options of the closest `tsconfig.json` or
   `jsconfig.json`, searching upward from the importing file to the scanned
   directory. In each directory, `tsconfig.json` is used first. A setting that
   is missing is taken from the local files in `extends`, where a later file
   overrides an earlier one. The files that `references` lists directly are
   used next.
2. For a path that starts with `#`, the `imports` field of the closest
   `package.json`.
3. For the name of a workspace package, the `exports` field of that package. A
   package without this field uses `module`, `main`, or an `index` file, and a
   longer path is resolved from its directory. A workspace package is a
   `package.json` that the scan finds. It is followed only when it lists
   `@playwright/test` as a dependency, so that application code is not
   examined as if it were a test helper.

An exact pattern is preferred to a pattern with `*`, and a longer prefix is
preferred to a shorter one. When a pattern has several targets or conditions,
the first one that leads to a source file in the scanned directory is used.
Conditions are not evaluated.

An alias produces the scope warning for imports that cannot be followed when it
matches a pattern in `paths` other than `*`, or when it starts with `@/`, `~/`,
or `#`. Any other path is treated as a package and is ignored without a warning.
The same applies to a target in `node_modules` and to a workspace package that
leads only to build output. Settings that are inherited from an npm package are
not read.

The closest settings file produces its own scope warning when it cannot be read
or parsed. The same applies when it inherits from a local file that is missing,
outside the scanned directory, or otherwise not readable for the scan, unless
`paths` is set by a file that overrides it.

### Missing tests

The command ends with an error when it finds neither a usable test file nor a
report. When it finds only files with a scope warning about an unrecognized
test, it reports these warnings and the findings of the imported files instead.

### Report discovery

`--input` selects one report explicitly. Without `--input` and `--no-report`,
the scan looks for these files.

- The `outputFile` paths of `json` reporters found in the configuration files.
- `playwright-report/results.json`, `test-results/results.json`,
  `playwright-report.json`, `playwright-results.json`, `test-results.json`,
  `results.json`, and `report.json` in the scanned directory.

Only a regular file with the extension `.json` that is not reached through a
symbolic link is considered. A file without a `suites` array is not a
Playwright report and is ignored. A file that cannot be read or is not a valid
report produces a scope warning, except for `results.json` and `report.json` in
the scanned directory.

One report is used. When there are several, none is used, and a scope warning
asks the user to select one with `--input`.

## Static rules

| Rule | Severity | Condition |
|---|---|---|
| `focused-test` | error | A Playwright test or suite call ends with `.only` |
| `fixed-wait` | warning | `waitForTimeout` is called. A numeric literal is recorded as `ms` |
| `forced-action` | warning | `force: true` is passed to `click`, `dblclick`, `tap`, `hover`, `fill`, `clear`, `check`, `uncheck`, `setChecked`, `selectOption`, `selectText`, `dragTo`, or `dragAndDrop` |
| `network-idle` | warning | `waitForLoadState('networkidle')` is called, or `waitUntil: 'networkidle'` is passed to a navigation method |
| `serial-suite` | info | `describe.serial` is used, or `describe.configure` sets the `serial` mode |
| `skipped-test` | info | A test or suite is declared with `.skip` or `.fixme`. A conditional `test.skip` inside a test is not reported |

A finding contains the rule, file, line, and column. Lines and columns start at
one. A test declaration in a loop counts once.

The totals add the following to the severities of the static findings. The
terminal and HTML output call the `info` level a note.

- Each failed test and each runner error in the report counts as an error.
- Each flaky test and each scope warning counts as a warning.

Findings are listed in the order of file, line, and column.

## Baseline

A baseline file is a JSON file with these fields.

| Field | Content |
|---|---|
| `schemaVersion` | Version of the format, currently 1 |
| `findings` | One entry with `file`, `rule`, and `count` for each file and rule |
| `warnings` | One entry with `file`, `reason`, and `count` for each file and scope warning |

`--update-baseline` writes the static findings and scope warnings of the current
scan in a fixed order, so that the same findings always give the same file. An
existing file does not need to be valid. The comparison below then uses the new
file.

With `--baseline`, the current numbers are compared with the file.

- An entry covers as many items of the same file and rule, or of the same file
  and scope warning, as its `count`. The remaining items are not covered.
- Notes are covered in the same way as errors and warnings.
- Failed tests, runner errors, and flaky tests are never covered.
- Only the items that are not covered are compared with the threshold.
- An entry whose `count` is higher than the current number is outdated. It is
  reported and does not change the exit code.

A baseline that is missing, larger than 2 MiB, not a regular file, or not valid
ends the command with exit code 2 before the scan.

## Report summary

### Outcomes

The status that Playwright assigned to a test determines its outcome.

| Status in the report | Outcome |
|---|---|
| `expected` | `passed` |
| `unexpected` | `failed` |
| `flaky` | `flaky` |
| `skipped` | `skipped` |

When a report has no such status, the attempts are compared with the expected
status. The outcome is `passed` when all attempts match, `flaky` when only some
of them match, `failed` when none matches, and `skipped` when there are no
attempts. Skipped and interrupted attempts are left out of this comparison.

The number of retries is the number of attempts after the first one. The
slowest tests are the five with the longest total time of all attempts. A test
with an attempt of unknown duration is not listed.

### Grouping of failures

The last attempt that did not match the expected status represents a failed
test. Its message is reduced to one of these symptoms.

- An unexpected pass.
- A known assertion, such as `Assertion: toBeVisible`.
- A strict locator violation.
- A network error.
- A closed page or browser.
- `Timeout` or `Failure`, with the name of the operation when it is known.

Tests are grouped when they have the same symptom and the same locator. When
the message has no locator, the source position of the error is used instead. A
failure with neither stays in a group of its own.

### Flaky tests

Each test with the outcome `flaky` is listed with its location, its project, the
number of retries, and the symptom of the last attempt that did not match the
expected status. The symptom is determined as described in
[Grouping of failures](#grouping-of-failures). Tests with more retries come
first. Titles and messages are not copied.

### Timeouts

When a test exceeds its time limit, Playwright first records an error that only
states the limit. The summary then looks for a later error in this order.

1. A call that was interrupted by the time limit.
2. An assertion that was interrupted by the time limit, which is an assertion
   without a `Timeout:` line of its own.

If neither exists, the first error is used. The timing analysis selects its
error by the same rule.

### File and project names

A path is kept when it is relative and the file has a JavaScript or TypeScript
extension. It is reduced to the file name when it is absolute or contains an
unsafe segment such as `..`. A value with another extension, a URL, or a value
that contains `?`, `#`, or a control character becomes `unknown`.

A project name is kept when it consists of up to 100 letters, digits, spaces,
and the characters `_`, `(`, `)`, `.`, and `-`. A name that contains a word
such as `token` or `password`, or a sequence of 36 or more identifier
characters, becomes `unknown`.

## Test layer suggestions

### Evidence

Each assertion in a test callback becomes one matcher name and a set of signal
labels, such as `dom`, `http`, `calculation`, `total`, or `click`. The labels
come from a fixed list. A matcher that is not in the known list becomes
`other`. Signals follow the order of the source and not the order of execution.

### Local rules

`--layers preview` applies the first matching row.

| Signals | Suggestion |
|---|---|
| `http` | `integration` |
| `visual`, `url`, or `visibility` | `e2e` |
| `dom` with `total`, `discount`, or `shipping` | `split` |
| `dom` | `e2e` |
| `calculation` without `request` | `unit` |
| Any other combination | `review` |

`split` means that the rule should be tested at a lower level while one
representative browser path is kept. `review` means that the evidence is not
sufficient for a suggestion.

### OpenAI Decisions

`--layers openai` sends the evidence to `https://api.openai.com/v1/decisions`
with the model `gpt-6-luna`. A request contains fixed instructions and choices,
matcher names, and signal labels. It does not contain source text, test titles,
selectors, expected values, paths, or URLs.

- Assertions with identical evidence are sent once.
- Each request contains at most 24 items.
- Each request ends after 30 seconds, and redirects are refused.
- An answer with a confidence below 0.8 becomes `review`.
- A missing, refused, duplicate, or invalid answer becomes `review`.

A failed request, an HTTP error, or a response without answers ends the command
with exit code 2. No suggestion is shown, and no report is written. The command
does not fall back to the local rules.

### Contradictions

In both modes, `unit` becomes `review` when no calculation was observed or when
the assertion checks a page or a response. `integration` becomes `review` when
no request or response was observed. The explanation, next step, and example
come from local text and not from the model.

## Timing analysis

The analysis reads the steps that the reporter recorded. A standard Playwright
JSON report has only `test.step` entries, so it supports only part of the
results.

### Fixed waits

A step whose title names `waitForTimeout` or reads `Wait for timeout` is a
fixed wait. When a named `test.step` encloses the call, the pair is counted
once at the position of the call. The configured time is known only when it is
part of the title, as in `waitForTimeout(400)`. Otherwise the report shows the
measured average.

### Shared setup hooks

A `beforeEach` hook that ran for two or more tests of one project is listed
with its position. Fixed waits and fixtures that were started inside the hook
are subtracted from its time. `beforeAll` is not listed, because it already
runs once for each worker. Only the last attempt of each test is used. When the
report records no hooks, `sharedHooks` is `null` and not an empty list.

### Shared opening steps

The analysis compares the names of the top-level `test.step` entries of tests
in the same project. The last step of each test is treated as its own work and
is left out. The sequence that accounts for the most time is selected first,
and a longer sequence is preferred when the times are equal. The tests in that
sequence are then removed, so that no time is counted twice. The time of a
sequence does not include fixed waits.

### Slow tests and the first failure

The five tests with the longest total time of all attempts are listed.

The first failure is the attempt that ended earliest among those that did not
match the expected status. If there is none, the first runner error is used.
Only the first line of its message is kept, up to 240 characters. Paths are
shortened to file names, email addresses are replaced, and text that follows a
word such as `token` or `password` and a colon or an equals sign is removed. A
report that `lib/reporter.cjs` wrote contains `[path]` instead of each path in
this line.

### Missing values

A value that was not recorded is `null` in the JSON output and `not measured`
in the HTML report. A sum that includes an unknown duration is also unknown.
When an attempt has no categorized steps and no fixed wait was seen, the number
of fixed waits is `null` and not zero.

## Benchmark and fault verification

### Methods and cases

Each method runs the twelve cases in `cases.cjs`.

| Method | Behavior |
|---|---|
| `slow` | Logs in, fills the cart, and sets the address in every case, with a fixed wait of 400 ms after each of the three operations |
| `lean` | Performs the same operations and waits for the expected state instead |
| `fork` | Performs the operations once for each worker and stores a snapshot. C01 runs the whole path, and the other cases restore the snapshot |

The snapshot copies only the member state in the memory of the local server.

### Order of runs

- `bench` runs the warm-up rounds first and then the measured rounds. Each
  round runs every method once. The first method changes with each round, in
  the order `slow`, `lean`, `fork`.
- `demo` is one measured round without a warm-up.
- `faults` runs all methods without a fault and then with each of the five
  faults, which gives 18 runs.

Every run starts a new Playwright process without retries. A run that exceeds
five minutes is stopped, and the remaining runs are not started. The same
applies when the command receives an interrupt or termination signal.

The elapsed time is measured with a monotonic clock from just before the
process starts until it ends. It includes the browser, the server, and the
saving and restoring of state.

### Faults

A fault run executes only the case that is affected by the fault.

| Fault | Case | Check | Expected | Actual |
|---|---|---|---|---|
| `coupon` | C02 | `CHECK_TOTAL` | 1100 | 1300 |
| `shipping` | C03 | `CHECK_TOTAL` | 2000 | 2300 |
| `decline` | C09 | `CHECK_STATUS` | `failed` | `completed` |
| `duplicate` | C01 | `CHECK_COUNT` | 1 | 2 |
| `cart` | C01 | `CHECK_CART` | 1 | 2 |

### Outcomes

| Outcome | Condition |
|---|---|
| `passed` | A run without a fault passed all twelve cases, and the recorded steps and fixed waits match the method |
| `detected` | A fault run failed with exactly the expected case, check, values, and phase |
| `detected-in-setup` | The `fork` method detected the `cart` fault while it prepared the state |
| `missed` | The affected case passed although the fault was injected |
| `execution-error` | Any other result, such as an unrelated failure, a missing or malformed report, an interrupted run, or an unexpected number of steps |

A run without a fault must also meet these conditions.

- Each case has one attempt.
- The `slow` method has 36 fixed waits with a configured total of 14,400 ms.
  The other methods have none.
- The `fork` method restores the state 11 times and prepares it at least once
  and at most once for each worker.

### Success of a command

`demo`, `bench`, and `faults` succeed when all of the following are true.

- All planned runs were completed in the planned order.
- Every run without a fault is `passed`.
- Every fault run is `detected` or `detected-in-setup`.
- All runs used the same browser version.
- The measured code did not change during the command.

### Statistics

Only measured rounds with the outcome `passed` are used. Warm-up rounds and
fault runs are excluded. The report contains the number of valid runs, the
minimum, the median, and the maximum. The median of an even number of values is
the mean of the two middle values.

The time saved is the median of the first method minus the median of the second
one, and the percentage is that value divided by the median of the first
method. `primary` compares `lean` with `fork`, and `waitRemoval` compares
`slow` with `lean`. A negative value means that the run took longer. Both
values are `null` when the command did not succeed.

### Comparison of environments

A benchmark and a fault verification have the same conditions when the
following values are equal and the code did not change during either of them.

- The SHA-256 hash of the lockfile and the files that define the sample and its
  measurement.
- The operating system, the CPU model, and the number of CPUs.
- The versions of Node.js, Playwright, and Chromium.
- The number of workers and the added latency.

The HTML report shows a notice when the conditions differ.

## Output formats

### e2e-analyzer.json

The `e2e-analyzer` command writes this file with `--out` and prints the same
data with `--json`.

| Field | Content |
|---|---|
| `schemaVersion` | Version of the format, currently 1 |
| `version` | Version of the analyzer |
| `configs` | Configuration files that were found |
| `files`, `declarations` | Number of test files and test declarations |
| `importedFiles` | Number of local files that were examined because tests import them |
| `findings` | Static findings with `file`, `rule`, `line`, `column`, `severity`, `advice`, and `ms` when it is known |
| `warnings` | Scope warnings with `file` and `reason` |
| `report` | Path of the report that was used, or `null` |
| `runtime` | Summary of the report, or `null`. Its `flakyTests` field lists `file`, `line`, `project`, `retries`, and `symptom` of each flaky test |
| `totals` | Number of `error`, `warning`, and `info` items |
| `baseline` | Present only with `--baseline`. It contains `file`, `totals` for the items that are not covered, `increased`, and `outdated` |
| `layers` | Present only with `--layers`. It contains `mode`, `model`, `requests`, and `rows` |

Each entry of `baseline.increased` contains `file`, `rule` or `reason`,
`severity`, the current `count`, and the number in the baseline as `known`.
`baseline.outdated` is the number of outdated entries.

`e2e-analyzer.html` shows the same result as a page.

### summary.json

`cli.cjs` writes `summary.json` and `index.html` together.

- For a single report, the file contains `diagnosis` with the timing analysis.
- For benchmark results, the file contains `benchmark`, `zero`, and
  `validation`, as far as they exist. `sameConditions` is added when a
  measurement and a fault verification are both present.

Each benchmark item contains `id`, `options`, `environment`, `planned`,
`entries`, and `ok`. A measurement adds `times`, `primary`, and `waitRemoval`,
and a fault verification adds `detected`. Each entry contains the `outcome`
value described in [Outcomes](#outcomes-1).

### Artifacts of a benchmark

```text
artifacts/
  <run-id>/
    run.json       conditions, order, exit codes, and elapsed times
    raw/           one report and one browser version file for each run
    pw-output/     output directory of Playwright
    refs.json      IDs of the related runs
    summary.json   combined result
    index.html     combined report
  latest           symbolic link to the most recent run
```

`refs.json` connects the runs that are shown together.

| Command | Effect on the references of the latest run |
|---|---|
| `demo` | Removes all of them and sets `benchmark` |
| `bench` with an added latency | Sets `benchmark` and removes `zero` |
| `bench` with a latency of 0 ms | Sets `zero` |
| `faults` | Sets `validation` |

The outcomes of all related runs are computed again from their raw reports each
time. Earlier runs are not moved or deleted. A related run whose directory no
longer exists is left out.

## Safety of output

The `e2e-analyzer` command checks the output directory before it writes a file.
It refuses a path that passes through a symbolic link. It also refuses to
replace an existing output file that is a link or a special file, or that has
another hard link. The same rules apply when it writes a baseline.

`cli.cjs analyze` refuses to write into the run directory that it reads. A run
reference in `refs.json` can contain only letters, digits, underscores, and
hyphens, so it cannot refer to another directory.

Both HTML reports escape `&`, `<`, `>`, and both kinds of quotation marks in
external text. Their content security policy blocks scripts and external
resources. The scan also replaces control characters in file names.
