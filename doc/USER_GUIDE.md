# User Guide

This guide explains how to diagnose your own Playwright project and how to read
the results. All options and default values are in
[CONFIGURATION.md](CONFIGURATION.md). To try the bundled demo first, follow
[GETTING_STARTED.md](GETTING_STARTED.md).

In the examples, your project is in `my-app` next to the clone.

## Prepare the command

Install the command from npm, or use it from a clone of this repository. You
need Node.js 22 or newer and npm. A clone also needs Git.

| Situation | Procedure |
|---|---|
| Use the command in a project | [Install from npm](#install-from-npm) |
| Inspect several projects, or measure hooks and operations | [Run from a clone](#run-from-a-clone) |
| Use a version that is not on npm | [Install from a local package file](#install-from-a-local-package-file) |
| Use a computer that cannot reach the npm registry | [Copy to an offline computer](#copy-to-an-offline-computer) |
| Check pull requests | [Run in GitHub Actions](#run-in-github-actions) |
| Change to a newer version | [Update the command](#update-the-command) |
| Stop using the command | [Remove the command](#remove-the-command) |

### Install from npm

Run these commands in your project.

```sh
npm install --save-dev e2e-audit
npx --no -- e2e-audit .
```

Commit `package.json` and `package-lock.json`, so that other developers and CI
use the same version. The option `--no` prevents npm from downloading the package
when it is not installed in the project.

The other examples in this guide run the command from a clone. Replace
`node bin/e2e-audit.cjs ../my-app` with `npx --no -- e2e-audit .`, and use paths
that are relative to your project. The package contains only the `e2e-audit`
command. To measure hooks and operations, use the reporter and `cli.cjs` from a
clone.

### Run from a clone

```sh
git clone https://github.com/id774/e2e-audit.git
cd e2e-audit
npm ci --omit=dev
node bin/e2e-audit.cjs ../my-app
```

`--omit=dev` leaves out Playwright, which only the bundled benchmark and the
browser tests need. The reporter and `cli.cjs analyze` work even without this
installation step.

If the command reports that `@babel/parser` is not installed, run
`npm ci --omit=dev` in the clone.

On macOS and Linux, you can create a link to run the command from any
directory. The directory that contains the link must be in your `PATH`.

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/bin/e2e-audit.cjs" ~/.local/bin/e2e-audit
e2e-audit ../my-app
```

To update the clone, run these commands in it.

```sh
git pull
npm ci --omit=dev
```

To keep using one version, check out its commit and install the dependencies
again. Replace `<commit>` with the commit ID.

```sh
git checkout <commit>
npm ci --omit=dev
```

### Install from a local package file

Create a package file in the clone and install it in your project.

```sh
mkdir -p ../my-app/vendor
npm pack --pack-destination ../my-app/vendor
cd ../my-app
npm install --save-dev ./vendor/e2e-audit-<version>.tgz
npx --no -- e2e-audit .
```

Replace `<version>` with the version in the file name that `npm pack` prints.

Commit the package file together with `package.json` and `package-lock.json`,
so that `npm ci` works for other developers and in CI. The option `--no`
prevents npm from downloading another package with the same name.

The package file contains only the `e2e-audit` command. To measure hooks and
operations, use the reporter and `cli.cjs` from the clone.

### Copy to an offline computer

Prepare the clone as described in [Run from a clone](#run-from-a-clone), and
create an archive that includes `node_modules`. Run this command in the parent
directory of the clone.

```sh
tar -czf e2e-audit.tar.gz --exclude=.git e2e-audit
```

Extract the archive on the other computer and run the command there. That
computer needs Node.js 22 or newer, but it does not need npm or a network
connection.

```sh
tar -xzf e2e-audit.tar.gz
node e2e-audit/bin/e2e-audit.cjs my-app
```

### Run in GitHub Actions

When the command is installed from npm in your project, run it after `npm ci`.

```yaml
- run: npm ci
- run: npx --no -- e2e-audit --no-report --fail-on error
```

To use a clone instead, check out this repository in a directory whose name
starts with a period. The scan skips such directories. In a directory with
another name, the scan would also count the sample tests of this repository.

This does not work when your configuration sets `testDir` to the root directory
of your project, because Playwright and the scan then read every directory
except `node_modules`. In that case, [install the command from
npm](#install-from-npm).

```yaml
- uses: actions/checkout@v5
- uses: actions/checkout@v5
  with:
    repository: id774/e2e-audit
    ref: <commit>
    path: .e2e-audit
    persist-credentials: false
- uses: actions/setup-node@v5
  with:
    node-version: 22
- run: npm ci --omit=dev --prefix .e2e-audit
- run: node .e2e-audit/bin/e2e-audit.cjs --no-report --fail-on error
```

Replace `<commit>` with a full commit ID, so that an update of this repository
does not change the result of your job without notice.

To show the findings on the lines that a pull request changes, add these steps
to a job that runs for the `pull_request` event. The first `actions/checkout`
step then needs the option `fetch-depth: 0`, because the comparison needs the
history of both branches.

```yaml
- run: >
    git diff --relative --no-ext-diff --src-prefix=a/ --dst-prefix=b/ -U0
    "$BASE"...HEAD > changes.diff
  env:
    BASE: ${{ github.event.pull_request.base.sha }}
- run: node .e2e-audit/bin/e2e-audit.cjs --no-report --diff changes.diff --annotate
```

GitHub shows the annotations next to the changed lines. See
[Check the changed lines](#check-the-changed-lines) for the details.

### Update the command

Before you update, read the entries in [VERSIONS](VERSIONS) for the versions
that are newer than yours. The version number does not show whether a version is
compatible. For some versions, this guide also has a section that explains what
to change, such as [Update to version 0.2.0](#update-to-version-020).

When the command is installed from npm, run these commands in your project.

```sh
npm install --save-dev e2e-audit@latest
npx --no -- e2e-audit --version
```

`npm update` is not sufficient for every new version, because it stays within
the range that `package.json` records. For example, the range `^0.2.0` does not
include version 0.3.0.

A new version can report more findings than the previous one. Scan your project
again before you commit `package.json` and `package-lock.json`.

To update a clone, see [Run from a clone](#run-from-a-clone). To update a local
package file, create a new file as described in
[Install from a local package file](#install-from-a-local-package-file).

### Remove the command

When the command is installed in your project, run this command there.

```sh
npm uninstall e2e-audit
```

Then remove the steps that run the command from your CI jobs and from the
instructions of your AI agent. npm does not delete the following files. Delete
the ones that you no longer need.

- The baseline file that `--update-baseline` created.
- The reports that `--out` wrote.
- The file `e2e-audit-report.json` that the reporter recorded.
- The local package file, if you installed the command from one.

If you use a clone, delete its directory. Also delete the link
`~/.local/bin/e2e-audit` if you created it.

## Scan your project

Run the command in the clone.

```sh
node bin/e2e-audit.cjs ../my-app
```

The command reads the source and does not run your tests or configuration. It
reads the test files and the local files that they import, such as page objects
and shared steps. If it finds a Playwright JSON report in one of the usual
places, it also summarizes that report. Use `--no-report` to inspect only the
source.

To make a CI job fail when there are findings, set a threshold.

```sh
node bin/e2e-audit.cjs ../my-app --no-report --fail-on error
```

If your project already has findings, see
[Fail only on new findings](#fail-only-on-new-findings).

## Read the findings

The first lines show the number of test files, imported files, static test
declarations, and configuration files, and the total number of errors, warnings,
and notes. Each rule then shows a suggestion and up to five locations. Use
`--json` or `--out` to see all of them.

| Finding | What to do |
|---|---|
| `focused-test` | Remove `.only` before merging, because it can exclude other tests |
| `missing-await` | Add `await`. Without it, the test can end before the call finishes, and a failure can be missed |
| `fixed-wait` | Wait for a visible result or a specific response |
| `forced-action` | Find out why the normal checks before the action fail |
| `network-idle` | Assert the expected state of the page |
| `swallowed-assertion` | Remove the error handler or let it throw the error again. If the result is only optional, use a condition instead of an assertion |
| `one-shot-check` | Use an assertion that waits, such as `await expect(locator).toHaveText(...)`, or `expect.poll` for another value |
| `serial-suite` | Check for shared state before running the tests in parallel |
| `skipped-test` | Review the skipped coverage and decide when to restore it |
| `no-assertion` | Add an assertion for the result of the operations |

`no-assertion` is a note, because the scan cannot always see how a test verifies
its result. A test that calls an imported function or a method of a page object
is not reported.

A scope warning means that the selection of files is uncertain. Check whether
the number of files matches your suite. These are common reasons.

- The configuration is built dynamically.
- A test directory of the configuration is missing, or the scan does not read
  it.
- A settings file such as `tsconfig.json` inherits from a file outside the
  scanned directory.
- A test imports a local file through a path that cannot be resolved. Path
  aliases are read from `tsconfig.json`, `jsconfig.json`, and `package.json`, so
  scan a directory that contains these files.
- No test was recognized in a test file, for example because a function in
  another file defines the tests. These tests are not counted.

A location is not a number of executions. A test in a loop or in several
projects is counted once in the source but can run many times.

## Read the configuration review

When the project has a Playwright configuration, the section
`Configuration review` shows settings to check. The command reads them without
running the configuration.

| Setting | Shown when |
|---|---|
| `retries` | A value is 3 or more. Many retries can hide unstable tests |
| `workers` | A value is 1. Tests then run one at a time |
| `timeout` | A value is 0, which means no limit, or more than two minutes |
| `forbidOnly` | It is not set or always `false`. A focused test can then exclude other tests in CI |
| `trace` | No value other than `off` is set. A failure is then harder to examine |

`review` means that the value was read. When a value depends on a condition,
such as `process.env.CI`, all values that could be read are shown together with
`(conditional)`. `unknown` means that the value could not be read, for example
because a function builds the configuration. Check these settings yourself.

The review is advice. A setting can be correct for your project, and the review
does not change the number of warnings or the exit code.

## Add a JSON report

Create a report with the JSON reporter of Playwright, and pass it to the
command. Run the first command in your project and the second one in the clone.

```sh
npx playwright test --reporter=json > results.json
```

```sh
node bin/e2e-audit.cjs ../my-app --input ../my-app/results.json
```

The output then also contains the outcome of the recorded run, groups of
similar failures, flaky tests, and the five slowest tests including retries.
Start with the largest group of failures. Tests in one group share a symptom and
a locator or source position, but they can still have different causes.

A flaky test gave the expected result only after a retry. The output shows the
number of retries, the location, the project, and the symptom of the last
attempt without the expected result.

The project is shown as `unknown` when the report contains no name for it, for
example because your configuration does not set `projects`. It is also shown as
`unknown` when the name could contain private data. The counts, durations, and
locations are not affected. The exact conditions are described in
[File and project names](DETAILED_DESIGN.md#file-and-project-names).

The file recorded by the reporter of this repository can be used in the same
way.

### See how tests with findings ended

With a report, the section `Findings in recorded tests` shows which findings
belong to tests that ran, and how many of these tests failed or were flaky. Use
it to decide which finding to correct first.

- A finding and a failure in the same test can have different causes. The list
  does not show that the finding caused the failure.
- The measured time of a fixed wait, and a fixed wait in an imported file,
  appear only with a file recorded by the reporter of this repository. A
  standard Playwright JSON report does not contain these calls.
- A recorded test that does not match one declaration in the source is only
  counted. This happens, for example, when the source changed after the run or
  when a function in another file defines the test.

## Compare with earlier runs

`--history` compares the current report with the reports of earlier runs. Save
the JSON report of each run under a different name in one directory, for example
with the date or the number of the CI job in the name.

```sh
node bin/e2e-audit.cjs ../my-app --input ../my-app/results.json --history ../my-app/history
```

The output shows these lists.

| List | Meaning |
|---|---|
| New failures | The test failed now but not in its previous run |
| Continuing failures | The test also failed in its previous run. The number of failed runs in a row is shown |
| Failures without an earlier result | No earlier run of the test was found |
| Unstable tests | The test both passed and failed in these runs, or it was flaky |
| Slower tests | The test took clearly longer than usual |

- The rates and the slower tests need five or more runs. The rates include the
  current run. A slower test needs five earlier runs in which it passed at the
  first attempt.
- The order of the runs comes from the start time in each report and not from
  the file name. The current report must be the latest one. It can also be in
  the history directory if you pass that file with `--input`. A copy of the
  current report in the directory ends the command with exit code 2, because
  two reports then have the same start time.
- When a run is split into parallel jobs with `--shard`, combine the parts into
  one report with the `merge-reports` command of Playwright first. Otherwise
  each part would count as a separate run.
- Use reports of the same kind of run. A change in the computer or in the number
  of workers also changes the durations.
- A test that was renamed or moved to another file counts as a new test. Moving
  a test within its file does not matter.

The directory can contain up to 100 JSON files. Remove old reports when you no
longer need them. The comparison does not change the exit code.

## Save the result

```sh
node bin/e2e-audit.cjs ../my-app --out ../my-app/diagnosis
```

The command writes `e2e-audit.html` for reading and `e2e-audit.json` for
other programs. It replaces existing files with the same names. The path must
not contain a symbolic link.

## Fail only on new findings

A project that already has findings can record them in a baseline file. The
threshold then applies only to findings that are not in the file.

Create the file and commit it to your project.

```sh
node bin/e2e-audit.cjs ../my-app --no-report --baseline ../my-app/e2e-baseline.json --update-baseline
```

Use the same file in the CI job.

```sh
node bin/e2e-audit.cjs ../my-app --no-report --baseline ../my-app/e2e-baseline.json --fail-on warning
```

The baseline contains the number of findings for each file and rule, and the
scope warnings. It does not contain line numbers, so moving code within a file
does not create a new finding. When the number for a file and rule increases,
the output shows the current number and the number in the baseline. It cannot
tell which of the locations is new. To see the findings on the lines that you
changed, use `--diff` as described in
[Check the changed lines](#check-the-changed-lines). A renamed file counts as a
new file.

Failed tests, flaky tests, and runner errors in a JSON report are never covered
by the baseline.

After you remove findings, run the command with `--update-baseline` again. The
output tells you when the baseline contains more findings than the current
source. Always scan the same directory, because the paths in the baseline are
relative to it.

## Check the changed lines

`--diff` shows the findings on the lines that a change adds. Create the diff in
the directory that you scan, and pass it to the command. This example compares
the current commit with the branch `main`.

```sh
cd ../my-app
git diff --relative --no-ext-diff --src-prefix=a/ --dst-prefix=b/ -U0 main...HEAD > ../changes.diff
cd ../e2e-audit
node bin/e2e-audit.cjs ../my-app --no-report --diff ../changes.diff
```

- The scanned files must be in the same state as the new side of the diff. The
  line numbers do not match otherwise.
- `--relative` makes the paths relative to the scanned directory. The two prefix
  options are needed when the settings of Git use other prefixes.
- A finding can also have its cause in a line that did not change. For example,
  removing the only assertion of a test creates a `no-assertion` finding at the
  first line of the test.

`--diff` does not change the exit code. `--fail-on` still applies to all
findings or, with `--baseline`, to the findings that are not in the baseline.

`--annotate` prints the findings as annotations for GitHub Actions. With
`--diff`, it prints only the findings on changed lines. With `--baseline`, it
prints only the findings of files and rules whose number increased. It prints up
to ten errors, ten warnings, and ten notes, because GitHub does not show more
for one step. The complete list is in the ordinary output.

## Get test layer suggestions

```sh
node bin/e2e-audit.cjs ../my-app --layers preview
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
npx playwright test --reporter=list,../e2e-audit/lib/reporter.cjs
node ../e2e-audit/cli.cjs analyze --input e2e-audit-report.json --out e2e-audit-result
```

Open `e2e-audit-result/index.html`. The existing `index.html` and
`summary.json` in the output directory are replaced. The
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

## Use with an AI agent

An AI agent that writes or changes Playwright tests can run the command before
it reports that its work is complete. It then corrects the findings itself, and
an exit code shows whether the check passed.

### What the check adds

- It finds problems that a passing test run can hide. Examples are an assertion
  whose failure is ignored, a test that operates a page without verifying a
  result, and a call without `await` that happens to finish in time.
- Each finding has a file, a line, and a suggestion, so the agent knows what to
  correct.
- One threshold covers the source and the recorded run. A failed test, a flaky
  test, and a fixed wait can all end the command with exit code 1.
- With a baseline, the findings that your project already has do not stop the
  agent.

The check uses fixed rules and does not call an AI service.

### Instructions for the agent

Prepare the clone as described in [Run from a clone](#run-from-a-clone). Then
add these instructions to the file that your agent reads, such as `AGENTS.md`.
The example assumes that the agent works in the directory of your project and
that the clone is next to it.

```markdown
## End-to-end tests

After you add or change an end-to-end test, run these commands in this order
before you report that the work is complete.

1. Run the tests and record the result.
   `npx playwright test --reporter=list,../e2e-audit/lib/reporter.cjs`
2. Check the test source and the recorded result.
   `node ../e2e-audit/bin/e2e-audit.cjs . --input e2e-audit-report.json --fail-on warning`

- The work is complete only when both commands end with exit code 0.
- When the second command ends with exit code 1, correct the cause of each
  error and warning, and run both commands again.
- When it ends with exit code 2, the check itself failed. Correct the command or
  its input, and do not treat the result as a success.
- Read the `no-assertion` notes too. They do not change the exit code. Add the
  missing assertion, or explain why the test does not need one.
- The output shows up to five locations for each rule. Add `--json` to the
  second command to see all of them.
- When a test fails because of a defect in the application, report the defect.
  Do not change the test to hide it.
- Do not pass the check by deleting or skipping a test, by removing or weakening
  an assertion, by raising the number of retries, or by changing the baseline.
- Report both exit codes and the findings that remain.
```

If your project already has findings or scope warnings, create a baseline
yourself before the agent starts, as described in
[Fail only on new findings](#fail-only-on-new-findings). Commit the file, and
add `--baseline e2e-baseline.json` to the second command in the instructions.

### What the check cannot guarantee

- An agent can overlook an instruction. Run the same check in CI, and review a
  change of the baseline file.
- The command does not know the specification of your application. It cannot
  tell whether a test verifies the right result, so review the tests yourself.
- The agent can read `e2e-audit-report.json`, which can contain values that a
  test passes to `fill`. Use test data without real credentials, add the file to
  the `.gitignore` of your project, and see
  [Review the files before sharing](#review-the-files-before-sharing).

## Review the files before sharing

- The output contains file paths and project names. A baseline file contains
  file paths too.
- `e2e-audit-report.json` keeps step names without changes. They can include
  values that a test passes to `fill`.
- The timing report contains test titles, step names, and the first line of the
  first failure message.

Do not commit or share these files until you have checked them.

## When something fails

Exit code 1 of the command means that the scan was completed and that the result
reached the threshold that `--fail-on` sets. Exit code 2 means that the command
could not produce a result. It then prints a message that starts with
`E2E Audit:`. All exit codes are defined in
[CONFIGURATION.md](CONFIGURATION.md#exit-codes).

| Message | What to do |
|---|---|
| `npx canceled due to missing packages` | npm shows this message and ends with exit code 1 when the command is not installed in the project. Run `npm ci` if `package.json` already lists `e2e-audit`. Otherwise, [install it from npm](#install-from-npm) |
| `@babel/parser is not installed` | Run `npm ci --omit=dev` in the clone |
| `Expected an existing directory` | Pass the directory of your project and not a file. Pass a report with `--input` |
| `No Playwright tests or report found` | Pass the directory that contains your Playwright configuration and tests |
| `Playwright config found but no readable test declarations` | Check that the `testDir` setting names an existing directory and that the test files have one of the [supported names](DETAILED_DESIGN.md#names-and-size-limits) |
| `Cannot read Playwright JSON` or `Invalid Playwright JSON report` | Create the report with the JSON reporter of Playwright, as described in [Add a JSON report](#add-a-json-report) |
| `Cannot read the baseline` | Check the path. If the file does not exist yet, create it with `--update-baseline` |

If the scan is completed but the number of test files is too low, read the scope
warnings as described in [Read the findings](#read-the-findings).

## Limitations

- Settings that are built dynamically, unusual file names, and tests that a
  function in another file defines cannot be followed completely.
- `no-assertion` does not report a test that calls a function which the scan
  cannot examine, because that function can contain an assertion.
- The recorded result of a test that contains a finding does not show that the
  finding caused it.
- An alias is resolved only when it is defined in one of the files described in
  [DETAILED_DESIGN.md](DETAILED_DESIGN.md#path-aliases-and-packages). An alias
  that is defined elsewhere and looks like a package name, such as
  `pages/login`, does not produce a scope warning.
- E2E Audit does not judge whether a changed test still detects defects.
  Check this yourself, for example by introducing a defect on purpose.
- Matching names or positions do not prove that a prepared state can be reused
  safely. Check that the inputs and the state are independent.

## Update to version 0.2.0

Version 0.2.0 renames E2E Analyzer to E2E Audit. The previous names are not
accepted as alternatives. Change them in your scripts, CI jobs, and agent
instructions.

| Previous name | New name |
|---|---|
| `id774/e2e-analyzer` | `id774/e2e-audit` |
| `bin/e2e-analyzer.cjs` | `bin/e2e-audit.cjs` |
| `e2e-analyzer` (package and command) | `e2e-audit` (package and command) |
| `e2e-analyzer.html` | `e2e-audit.html` |
| `e2e-analyzer.json` | `e2e-audit.json` |
| `E2E_ANALYZER_REPORT` | `E2E_AUDIT_REPORT` |
| `analyzer-report.json` (default output of the reporter) | `e2e-audit-report.json` |
| `E2E Analyzer` (messages, reports, and annotations) | `E2E Audit` |

The reporter ignores `E2E_ANALYZER_REPORT` without a message. The command does
not delete report files that an earlier version wrote under the previous names.
You can continue to use existing baseline files and recorded reports, because
the command does not check a product name in them.

If the `.gitignore` of your project lists `analyzer-report.json`, add
`e2e-audit-report.json` to it. The recorded file can contain values that a test
passes to `fill`.

Version 0.2.0 also examines the local files that your tests import, and it
recognizes tests that use a custom test function or another name for one. It
also warns about test directories and path settings that it cannot read. A CI
job that uses `--fail-on` can therefore fail because of findings and scope
warnings that earlier versions did not report. Correct them, or record them as
described in [Fail only on new findings](#fail-only-on-new-findings).

The new rules `missing-await`, `swallowed-assertion`, and `one-shot-check` can
also make such a job fail. `missing-await` is an error, so it also reaches the
threshold `--fail-on error`. The new rule `no-assertion` is a note and does not
change the exit code.

`--input`, `--baseline`, `--history`, and `--diff` can each be given only once.
Earlier versions used only the last `--input` option without a message. A script
that repeats it now ends with exit code 2, or with exit code 1 for
`cli.cjs analyze`. To analyze a run that was split into several reports, combine
them with the `merge-reports` command of Playwright.

Version 0.2.0 reads `playwright-ct.config` files, so the results of a project
with component tests can change. The `symptom` of a failure now names every
documented assertion of Playwright. Earlier versions showed many of them as
`Timeout` or `Failure`.

Version 0.2.0 examines every directory of a `testDir` that the configuration
sets, except for `node_modules`. Earlier versions left out directories such as
`build` or `vendor` without a message. A project with tests in such a directory
can show more test files and findings than before.

Version 0.2.0 leaves out a `testDir` when it is certain that no project uses it.
A project with such a directory can show fewer test files and findings than
before. The conditions are described in
[Configuration files](DETAILED_DESIGN.md#configuration-files).

In the `summary.json` file of a timing report, `sharedHooks` is now `null` when
the report records no hooks. A program that reads this field must accept this
value.

## Update to version 0.1.1

Version 0.1.1 changed the outcome values in `summary.json` and the status
values of the sample shop. Benchmark results recorded with version 0.1.0 or
earlier cannot be compared or analyzed again. If your clone has an `artifacts`
directory from an earlier version, move or delete it before you run a
benchmark.
