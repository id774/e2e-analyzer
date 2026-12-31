# Detailed Design

This document defines how E2E Audit selects files, applies its rules, judges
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

In a test directory that a configuration names with a literal `testDir`, the scan
collects the test files of every directory except `node_modules`, as Playwright
does. Symbolic links are still skipped. The additional directories are not
searched for configuration files or a `package.json`.

A directory that cannot be listed produces a scope warning.

### Names and size limits

| Kind | Name | Size limit |
|---|---|---|
| Configuration | `playwright.config.*` or `playwright.<name>.config.*`, or the same names that start with `playwright-ct` for component tests, with the extension `js`, `cjs`, `mjs`, `ts`, `cts`, or `mts` | 2 MiB |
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
- The settings of the [configuration review](#configuration-review).

The directories to scan are determined as follows.

- A literal `testDir` is resolved from the directory of the configuration file.
  An absolute path or a path outside the scanned directory is ignored with a
  scope warning. A directory that is missing, that is inside `node_modules`, or
  that is reached through a symbolic link also produces a scope warning.
- A project without `testDir` uses the directory of the configuration file when
  the configuration sets no `testDir` of its own.
- A configuration in which no literal `testDir` is found uses its own
  directory.
- A `testDir` that no project uses is left out, as in Playwright. This applies
  when a later value in the same object replaces it, or when every project sets
  a `testDir` of its own. When this is not certain, all literal directories are
  scanned. Examples are several arguments of `defineConfig`, a condition, a part
  that cannot be read, and another use of the objects of the configuration in the
  file, which can change them.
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
| `missing-await` | error | A statement consists of an assertion that waits, an operation, or a `test.step` without `await`. See [Missing await](#missing-await) |
| `fixed-wait` | warning | `waitForTimeout` is called. A numeric literal is recorded as `ms` |
| `forced-action` | warning | `force: true` is passed to `click`, `dblclick`, `tap`, `hover`, `fill`, `clear`, `check`, `uncheck`, `setChecked`, `selectOption`, `selectText`, `dragTo`, or `dragAndDrop` |
| `network-idle` | warning | `waitForLoadState('networkidle')` is called, or `waitUntil: 'networkidle'` is passed to a navigation method |
| `swallowed-assertion` | warning | The error handler of an assertion ignores its failure. See [Ignored failures](#ignored-failures) |
| `one-shot-check` | warning | An assertion checks a value that was read from the page once. See [Values that are read once](#values-that-are-read-once) |
| `serial-suite` | info | `describe.serial` is used, or `describe.configure` sets the `serial` mode |
| `skipped-test` | info | A test or suite is declared with `.skip` or `.fixme`. A conditional `test.skip` inside a test is not reported |
| `no-assertion` | info | A test operates a page and nothing indicates that it verifies a result. See [Tests without an assertion](#tests-without-an-assertion) |

A finding contains the rule, file, line, and column. Lines and columns start at
one. A test declaration in a loop counts once.

The totals add the following to the severities of the static findings. In the
terminal and HTML output, the totals call the `info` level a note.

- Each failed test and each runner error in the report counts as an error.
- Each flaky test and each scope warning counts as a warning.

Findings are listed in the order of file, line, and column. At the same
position, `missing-await`, `no-assertion`, `one-shot-check`, and
`swallowed-assertion` follow the other rules in this order.

## Ineffective checks

The rules `missing-await`, `swallowed-assertion`, `one-shot-check`, and
`no-assertion` apply only to the following calls, so that the synchronous
assertions of other test libraries are not reported.

An assertion is a matcher after `expect(...)`, `expect.soft(...)`, or
`expect.poll(...)`, also with `.not`, `.resolves`, or `.rejects`. The file must
obtain `expect` from Playwright or from a local file. In a file of a selected
test directory, any package other than another test runner is accepted too. A
global `expect` is not examined.

A Playwright target is one of these expressions.

- The identifier `page`, or a member of that name such as `this.page`.
- A chain of calls that contains `locator`, `frameLocator`, or `contentFrame`.
- A chain of calls that contains a method whose name starts with `getBy`. It
  must start at a target, or the file must obtain `test` or `expect` as
  described above.
- A `const` variable whose value is such a locator, and a chain that starts at
  it. `await` before the locator does not change this.

An assertion that waits uses one of the matchers for a page, a locator, or a
response, such as `toBeVisible`, `toHaveText`, `toHaveURL`, or `toBeOK`, or it
uses `toPass`. Any matcher after `expect.poll`, `.resolves`, or `.rejects` also
belongs to this group.

### Missing await

A finding is reported when a whole statement is one of these calls and nothing
handles the returned promise. `await`, `void`, `return`, `then`, `catch`, and
`finally` count as handling it.

- An assertion that waits.
- One of these methods of a Playwright target: the actions listed for
  `forced-action`, `goto`, `reload`, `goBack`, `goForward`, `setContent`,
  `press`, `pressSequentially`, `type`, `setInputFiles`,
  `scrollIntoViewIfNeeded`, `focus`, `blur`, `dispatchEvent`, `waitFor`,
  `waitForTimeout`, `waitForLoadState`, `waitForNavigation`, `waitForURL`,
  `waitForSelector`, `waitForResponse`, `waitForRequest`, `waitForEvent`, and
  `waitForFunction`.
- `step` of a recognized test function.

A call that is assigned to a variable, is an element of an array or an argument,
or is the result of an arrow function without a block is not reported.

### Ignored failures

An error handler does not use a failure when its block is empty or contains only
calls of `console` methods. The block can end with a `return`, and an arrow
function without a block is treated as a single `return`. The handler then has
one of these results.

| Result | Returned expression |
|---|---|
| Nothing | No expression, `undefined`, a call of a `console` method, or `void` before such a call or before a fixed value |
| Fixed value | A literal such as `null`, `false`, `1`, or `'a'`, a template string without an expression, `NaN`, `Infinity`, a unary operator such as `-` before a fixed value, or an array or object that contains only fixed values |

A handler that returns any other expression is not examined further, because it
can use the failure. A finding is reported for each assertion in one of these
places.

- Directly in the block of a `try` statement whose `catch` block does not use
  the failure and returns nothing. An assertion in a nested function is not
  included. When the `catch` block contains a `return`, the assertion is
  reported only if every other `return` of the function also returns nothing,
  because another value can report a success.
- Before `.catch(...)` with a function written there that does not use the
  failure and returns nothing.
- Before `.catch(...)` with a function written there that does not use the
  failure and returns a fixed value, when the call is a whole statement, with or
  without `await` or `void`. Otherwise the code can use the result, for example
  in a variable or a condition, and the value then shows the failure.

`expect.soft` is not reported, because Playwright records its failure.

### Values that are read once

A finding is reported when the argument of an assertion directly awaits one of
these methods of a Playwright target and the matcher does not wait:
`isVisible`, `isHidden`, `isEnabled`, `isDisabled`, `isChecked`, `isEditable`,
`textContent`, `innerText`, `inputValue`, `getAttribute`, `count`,
`allTextContents`, and `allInnerTexts`.

A function that `expect.poll` or `toPass` repeats is not examined. A value that
is stored in a variable first is not reported.

### Tests without an assertion

A finding is reported at the declaration of a test when all of these conditions
are met. Declarations in imported files are not examined.

- The file contains the callback of the test.
- The test is not declared with `skip`, `fixme`, or `fail`. A test that is
  expected to fail passes only when one of its operations fails.
- The test calls an action or a navigation method, `press`,
  `pressSequentially`, `type`, `setInputFiles`, or `dispatchEvent` of a
  Playwright target at least once.
- The callback, the functions of the same file that it calls, and the
  `afterEach` callbacks of the file contain no sign of a verification.

These are the signs of a verification.

- An assertion or a `throw` statement.
- A call of `waitFor`, `waitForURL`, `waitForSelector`, `waitForResponse`,
  `waitForRequest`, `waitForEvent`, or `waitForFunction`.
- A call of `storageState`, because a test that saves a login state prepares
  other tests.
- A call of a function or method that the scan cannot examine, such as an
  imported function, a method of a page object, or a function that is passed as
  an argument. It can contain an assertion.

The standard objects of JavaScript, `console`, `process`, `setTimeout`, the
methods of the Playwright objects `page`, `context`, `browser`, and `request`,
and `step`, `info`, `setTimeout`, and `slow` of a test function are known and
are not such a sign.

## Configuration review

The scan reads these settings from each configuration file. The result is advice
and is not a finding. It does not change the totals or the exit code, and it is
neither recorded in a baseline nor annotated.

| Setting | Location | Values to review |
|---|---|---|
| `retries` | Top level and each project | 3 or more |
| `workers` | Top level and each project | 1 |
| `timeout` | Top level and each project | 0, which means no limit, or more than 120000 ms |
| `forbidOnly` | Top level | Not set, or only `false` |
| `trace` | `use` at the top level and in each project | Not set, or only `off`, in all of these places |

`expect.timeout` and the `timeout` of `webServer` are not reviewed.

Values are followed as described in [Configuration files](#configuration-files).
The last value of a repeated setting is used.

- Numbers that are combined with `*` and `+` are calculated.
- Both branches of a condition are read. For `??`, `||`, and `&&`, the side that
  can be read counts as one of the branches. A spread object with a condition is
  read in the same way.
- `undefined` counts as not set.
- `trace` can be a string or an object with `mode`.
- An element of `devices` from Playwright contains none of these settings.
- When `defineConfig` receives several objects, their `use` objects and their
  projects with the same name are merged, as Playwright does. Other values are
  replaced by the last one.

The state is determined as follows.

- `retries`, `workers`, and `timeout` are `review` when at least one value that
  was read is in the table above. Without such a value, the state is `unknown`
  when a branch cannot be read. A setting that is missing is not shown.
- `forbidOnly` is not shown when a branch is `true` or cannot be read, as in
  `!!process.env.CI`. It is `unknown` when it is not found and the top level
  contains a spread object that cannot be read.
- `trace` is shown at most once for each configuration file. It is not shown
  when any branch has a value other than `off`. Otherwise it is `unknown` when a
  part of the top level, of `use`, or of `projects` cannot be read.

An entry is located at the setting, or at the configuration object when the
setting is missing. The same setting at the same position is shown once. Entries
are listed in the order of file, line, and column, and then in the order of the
table. A configuration file that cannot be parsed has no entry.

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
- A strict locator violation, also when it occurs in an assertion.
- A documented assertion of Playwright, such as `Assertion: toBeVisible`.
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
characters, becomes `unknown`. A test without a project name also has the project
`unknown`, for example when the configuration does not set `projects`.

## Findings in recorded tests

When a report is used and at least one test file was found, the static findings
are connected with the recorded tests. The connection does not change
severities, totals, or the exit code, and it does not show a cause.

### Matching of tests

A standard JSON report states file names relative to `testDir`, and
`lib/reporter.cjs` states them relative to the working directory of the run. A
scanned file is therefore a candidate when its path is the recorded name or ends
with a slash and the recorded name.

- A test is matched when exactly one candidate has a declaration in the recorded
  line. This is the line of `test` or of the last member, such as `fail`.
- When that line has several declarations, the recorded column selects one of
  them. Without a clear selection, the test is not matched.
- Several recorded tests can belong to one declaration, for example in a loop or
  in several projects.
- Skipped tests are left out, because they did not run.

### Findings of a test

A finding belongs to a test in one of these cases.

- It is located in the call that declares the test, or in a function of the same
  file that the call uses as its callback.
- It is a `fixed-wait` finding, and its position is that of a recorded fixed
  wait. This also applies to imported files.

A recorded fixed wait is a step of the category `pw:api` whose title starts with
`Wait for timeout` or contains `waitForTimeout`, at any depth. Playwright
records the position of the name `waitForTimeout`.

`focused-test`, `skipped-test`, and `serial-suite` are left out, because they
concern the selection and order of tests.

Findings with more failed and flaky tests come first, and then those with a
longer measured waiting time. An unknown time comes last. The order of files,
lines, and columns decides between equal entries. The terminal shows the first
five.

## Comparison with earlier runs

`--history` reads the reports in a directory and compares them with the current
report. The comparison does not change severities, totals, or the exit code.

### Reports of earlier runs

All regular files with the extension `.json` that are directly in the directory
are read, up to 100 files of 64 MiB each. Subdirectories, symbolic links, and
files whose names start with a period are ignored. A JSON file without a
`suites` array is not a Playwright report and is ignored, and the current report
is left out. A directory without an earlier report is valid.

The value `stats.startTime` determines the order. Every report must have a
different start time, and the current report must be the latest. Otherwise the
command ends with exit code 2, as it does for a file that is not a valid report.

### Identity of a test

Two records belong to the same test when the ID that Playwright gives to it and
the project are the same. The ID does not depend on the line of the test. A test
without an ID is not compared. The same applies to a test whose ID and project
appear more than once in one of the reports. IDs are not written to the output.

### Verdicts

Skipped tests are not observations. Only tests that ran in the current report
are compared.

| Verdict | Condition |
|---|---|
| `new` failure | The test failed, and it passed or was flaky in its latest earlier observation |
| `continuing` failure | The test failed, and it also failed in its latest earlier observation |
| `undetermined` failure | The test failed, and it has no earlier observation |
| Unstable | The observations, including the current one, contain both a pass and a failure. A flaky result counts as both |
| Slower | The current duration is at least 1.5 times the median of the earlier ones and at least 1000 ms longer |

- The failure rate and the flaky rate are the shares of `failed` and `flaky`
  results. They are calculated from five or more observations, including the
  current one, and are `null` otherwise.
- A duration is compared only when the test passed at the first attempt now and
  in at least five earlier runs. Only those earlier runs are used. When no test
  can be compared, the list is `null` and not empty.
- The median is calculated as described in [Statistics](#statistics).

Failures are listed in the order of the table, then by file and line. Unstable
tests with more failed and flaky results come first, and slower tests with a
greater difference to the median come first. The terminal shows five entries of
each list.

## Findings on changed lines

### Diff

`--diff` reads a unified diff of up to 64 MiB from a regular file and selects
the static findings that are located on added lines. The selection does not
change the exit code.

- Paths have the prefixes `a/` and `b/` and are relative to the scanned
  directory. Quoted paths are decoded as UTF-8.
- The line numbers in the header of a hunk determine where it ends, so an added
  line that looks like a file header is not mistaken for one.
- Deleted lines, renamed files without other changes, and binary files add no
  line. An empty file is a valid diff without added lines.
- A file with added lines must exist in the scanned directory. A path that is
  absolute or leads outside of it ends the command with exit code 2.
- Combined diffs of merge commits are not supported.

The terminal shows the first five findings.

### Annotations

`--annotate` prints workflow commands of GitHub Actions after the ordinary
output.

```text
::<command> file=<path>,line=<line>,col=<column>,title=E2E Audit <rule>::<advice>
```

- `error`, `warning`, and `info` findings use the commands `error`, `warning`,
  and `notice`.
- With `--diff`, only the findings on added lines are printed. With
  `--baseline`, only findings whose file and rule are listed in
  `baseline.increased` are printed. Both conditions apply when both options are
  given.
- Up to ten commands of each kind are printed, because GitHub shows ten for one
  step. Errors come first, then warnings, and then notices, each in the order of
  the findings.
- The path is relative to `GITHUB_WORKSPACE`, or to the working directory when
  this variable is not set. When the scanned directory is outside of it, the
  path is relative to the scanned directory.
- `%`, carriage returns, and line feeds are replaced with `%25`, `%0D`, and
  `%0A`. In the path and the title, `:` and `,` are also replaced with `%3A` and
  `%2C`. Other control characters are replaced with a question mark.

Nothing is printed when no finding is selected.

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
once at the position of the call. When it encloses several calls, each call is
counted. The configured time is known only when it is part of the title, as in
`waitForTimeout(400)`, and the step encloses at most one call. Otherwise the
report shows the measured average.

### Shared setup hooks

A `beforeEach` hook that ran for two or more tests of one project is listed
with its position. Fixed waits and fixtures that were started inside the hook
are subtracted from its time. `beforeAll` is not listed, because it already
runs once for each worker. Only the last attempt of each test is used. When the
report records no hooks, `sharedHooks` is `null` and not an empty list.

The reporter records the kind of each hook as `kind`, because the title of a
step does not show it when the hook has a title of its own. Without this field,
such a `beforeAll` hook can still be listed. The field is missing in a file from
an earlier version, and when hooks of several kinds have the same title and the
same position.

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
A report without any test is accepted when it contains a runner error, for
example because the global setup failed.

Only the first line of the message is kept, up to 240 characters. Paths are
shortened to file names, and email addresses are replaced. The rest of the line
is removed after a name that contains `token`, `password`, `secret`, `cookie`,
`authorization`, or `api_key` and is followed by a colon or an equals sign. The
name can be longer, such as `access_token`, and can be in quotation marks. A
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

### e2e-audit.json

The `e2e-audit` command writes this file with `--out` and prints the same
data with `--json`.

| Field | Content |
|---|---|
| `schemaVersion` | Version of the format, currently 1 |
| `version` | Version of E2E Audit |
| `configs` | Configuration files that were found |
| `files`, `declarations` | Number of test files and test declarations |
| `importedFiles` | Number of local files that were examined because tests import them |
| `findings` | Static findings with `file`, `rule`, `line`, `column`, `severity`, `advice`, and `ms` when it is known |
| `settings` | Entries of the configuration review with `file`, `line`, `column`, `setting`, `state`, `values`, `conditional`, and `advice` |
| `warnings` | Scope warnings with `file` and `reason` |
| `report` | Path of the report that was used, or `null` |
| `runtime` | Summary of the report, or `null`. Its `flakyTests` field lists `file`, `line`, `project`, `retries`, and `symptom` of each flaky test |
| `related` | Findings in recorded tests, or `null` when no report or no test file was found |
| `totals` | Number of `error`, `warning`, and `info` items |
| `history` | Present only with `--history`. Comparison with earlier runs |
| `diff` | Present only with `--diff`. It contains the diff as `file`, the number of files with added lines as `files`, the selected `findings`, and their `totals` |
| `baseline` | Present only with `--baseline`. It contains `file`, `totals` for the items that are not covered, `increased`, and `outdated` |
| `layers` | Present only with `--layers`. It contains `mode`, `model`, `requests`, and `rows` |

Each entry of `baseline.increased` contains `file`, `rule` or `reason`,
`severity`, the current `count`, and the number in the baseline as `known`.
`baseline.outdated` is the number of outdated entries.

In an entry of `settings`, `state` is `review` or `unknown`. `values` contains
the values that were read and is empty when the setting is missing.
`conditional` is `true` when the value depends on a condition.

`related` contains these fields.

| Field | Content |
|---|---|
| `matched`, `unmatched` | Number of tests that ran and were or were not matched with a declaration |
| `items` | Findings with at least one recorded test. Each contains `file`, `line`, `column`, `rule`, the number of `tests`, and how many of them `failed` or were `flaky` |

Each item also contains `calls`, the number of recorded calls of a fixed wait in
all attempts, and `waitMs`, their measured time. `calls` is `null` for other
rules and when the report does not record the positions of steps. `waitMs` is
also `null` when a duration is unknown.

`history` contains these fields.

| Field | Content |
|---|---|
| `directory` | Directory of the earlier reports |
| `runs` | Number of earlier reports |
| `tests`, `notCompared` | Number of current tests with and without an earlier observation that can be used |
| `failures` | Failed tests with `file`, `line`, `project`, `symptom`, `state`, and the number of failed runs in a row as `runs` |
| `unstable` | Unstable tests with `file`, `line`, `project`, `observed`, `failed`, `flaky`, `failureRate`, and `flakyRate` |
| `slower` | Slower tests with `file`, `line`, `project`, `durationMs`, and `medianMs`, or `null` when no duration can be compared |

`diff.file` and `history.directory` are reduced to the last name when they are
outside the scanned directory.

`e2e-audit.html` shows the same result as a page.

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

The `e2e-audit` command checks the output directory before it writes a file.
It refuses a path that passes through a symbolic link. It also refuses to
replace an existing output file that is a link or a special file, or that has
another hard link. The same rules apply when it writes a baseline.

`cli.cjs analyze` refuses to write into the run directory that it reads. A run
reference in `refs.json` can contain only letters, digits, underscores, and
hyphens, so it cannot refer to another directory.

Both HTML reports escape `&`, `<`, `>`, and both kinds of quotation marks in
external text. Their content security policy blocks scripts and external
resources. The scan also replaces control characters in file names.
