# User Guide

This guide explains how to diagnose your own Playwright project and how to read
the results. All options and default values are in
[CONFIGURATION.md](CONFIGURATION.md). To try the bundled demo first, follow
[GETTING_STARTED.md](GETTING_STARTED.md).

In the examples, your project is in `my-app` next to the clone.

## Prepare the command

This version is not published on npm. Use it from a clone of this repository.
You need Git, Node.js 22 or newer, and npm.

| Situation | Procedure |
|---|---|
| Diagnose projects on your own computer | [Run from a clone](#run-from-a-clone) |
| Fix the version in the `package.json` of a project | [Install from a local package file](#install-from-a-local-package-file) |
| Use a computer that cannot reach the npm registry | [Copy to an offline computer](#copy-to-an-offline-computer) |
| Check pull requests | [Run in GitHub Actions](#run-in-github-actions) |

Do not run `npx e2e-analyzer` in a project where this version is not
installed. In that case, npm offers the package that is published from
`ma-eguchi/e2e-analyzer` instead.

### Run from a clone

```sh
git clone https://github.com/id774/e2e-analyzer.git
cd e2e-analyzer
npm ci --omit=dev
node bin/e2e-analyzer.cjs ../my-app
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
ln -s "$PWD/bin/e2e-analyzer.cjs" ~/.local/bin/e2e-analyzer
e2e-analyzer ../my-app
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
npm install --save-dev ./vendor/e2e-analyzer-<version>.tgz
npx --no -- e2e-analyzer .
```

Replace `<version>` with the version in the file name that `npm pack` prints.

Commit the package file together with `package.json` and `package-lock.json`,
so that `npm ci` works for other developers and in CI. The option `--no`
prevents npm from downloading another package with the same name.

The package file contains only the `e2e-analyzer` command. To measure hooks and
operations, use the reporter and `cli.cjs` from the clone.

### Copy to an offline computer

Prepare the clone as described in [Run from a clone](#run-from-a-clone), and
create an archive that includes `node_modules`. Run this command in the parent
directory of the clone.

```sh
tar -czf e2e-analyzer.tar.gz --exclude=.git e2e-analyzer
```

Extract the archive on the other computer and run the command there. That
computer needs Node.js 22 or newer, but it does not need npm or a network
connection.

```sh
tar -xzf e2e-analyzer.tar.gz
node e2e-analyzer/bin/e2e-analyzer.cjs my-app
```

### Run in GitHub Actions

Check out this repository in a directory whose name starts with a period. The
scan skips such directories. In a directory with another name, the scan would
also count the sample tests of this repository.

```yaml
- uses: actions/checkout@v5
- uses: actions/checkout@v5
  with:
    repository: id774/e2e-analyzer
    ref: <commit>
    path: .e2e-analyzer
    persist-credentials: false
- uses: actions/setup-node@v5
  with:
    node-version: 22
- run: npm ci --omit=dev --prefix .e2e-analyzer
- run: node .e2e-analyzer/bin/e2e-analyzer.cjs --no-report --fail-on error
```

Replace `<commit>` with a full commit ID, so that an update of this repository
does not change the result of your job without notice.

## Scan your project

Run the command in the clone.

```sh
node bin/e2e-analyzer.cjs ../my-app
```

The command reads the source and does not run your tests or configuration. It
reads the test files and the local files that they import, such as page objects
and shared steps. If it finds a Playwright JSON report in one of the usual
places, it also summarizes that report. Use `--no-report` to inspect only the
source.

To make a CI job fail when there are findings, set a threshold.

```sh
node bin/e2e-analyzer.cjs ../my-app --no-report --fail-on error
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
| `fixed-wait` | Wait for a visible result or a specific response |
| `forced-action` | Find out why the normal checks before the action fail |
| `network-idle` | Assert the expected state of the page |
| `serial-suite` | Check for shared state before running the tests in parallel |
| `skipped-test` | Review the skipped coverage and decide when to restore it |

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
similar failures, flaky tests, and the five slowest tests including retries.
Start with the largest group of failures. Tests in one group share a symptom and
a locator or source position, but they can still have different causes.

A flaky test gave the expected result only after a retry. The output shows the
number of retries, the location, the project, and the symptom of the last
attempt without the expected result.

The file recorded by the reporter of this repository can be used in the same
way.

## Save the result

```sh
node bin/e2e-analyzer.cjs ../my-app --out ../my-app/diagnosis
```

The command writes `e2e-analyzer.html` for reading and `e2e-analyzer.json` for
other programs. It replaces existing files with the same names. The path must
not contain a symbolic link.

## Fail only on new findings

A project that already has findings can record them in a baseline file. The
threshold then applies only to findings that are not in the file.

Create the file and commit it to your project.

```sh
node bin/e2e-analyzer.cjs ../my-app --no-report --baseline ../my-app/e2e-baseline.json --update-baseline
```

Use the same file in the CI job.

```sh
node bin/e2e-analyzer.cjs ../my-app --no-report --baseline ../my-app/e2e-baseline.json --fail-on warning
```

The baseline contains the number of findings for each file and rule, and the
scope warnings. It does not contain line numbers, so moving code within a file
does not create a new finding. When the number for a file and rule increases,
the output shows the current number and the number in the baseline. It cannot
tell which of the locations is new. A renamed file counts as a new file.

Failed tests, flaky tests, and runner errors in a JSON report are never covered
by the baseline.

After you remove findings, run the command with `--update-baseline` again. The
output tells you when the baseline contains more findings than the current
source. Always scan the same directory, because the paths in the baseline are
relative to it.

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

- The output contains file paths and project names. A baseline file contains
  file paths too.
- `analyzer-report.json` keeps step names without changes. They can include
  values that a test passes to `fill`.
- The timing report contains test titles, step names, and the first line of the
  first failure message.

Do not commit or share these files until you have checked them.

## Limitations

- Settings that are built dynamically, unusual file names, and tests that a
  function in another file defines cannot be followed completely.
- An alias is resolved only when it is defined in one of the files described in
  [DETAILED_DESIGN.md](DETAILED_DESIGN.md#path-aliases-and-packages). An alias
  that is defined elsewhere and looks like a package name, such as
  `pages/login`, does not produce a scope warning.
- The analyzer does not judge whether a changed test still detects defects.
  Check this yourself, for example by introducing a defect on purpose.
- Matching names or positions do not prove that a prepared state can be reused
  safely. Check that the inputs and the state are independent.

## Update to version 0.1.2

Version 0.1.2 also examines the local files that your tests import, and it
recognizes tests that use a custom test function or another name for one. It
also warns about test directories and path settings that it cannot read. A CI
job that uses `--fail-on` can therefore fail because of findings and scope
warnings that earlier versions did not report. Correct them, or record them as
described in [Fail only on new findings](#fail-only-on-new-findings).

In the `summary.json` file of a timing report, `sharedHooks` is now `null` when
the report records no hooks. A program that reads this field must accept this
value.

## Update to version 0.1.1

Version 0.1.1 changed the outcome values in `summary.json` and the status
values of the sample shop. Benchmark results recorded with version 0.1.0 or
earlier cannot be compared or analyzed again. If your clone has an `artifacts`
directory from an earlier version, move or delete it before you run a
benchmark.
