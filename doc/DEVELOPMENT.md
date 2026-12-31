# Development Guide

This guide explains how to prepare a development environment, which checks to
run, and how to record a version. The rules for changes are defined in
[POLICY.md](POLICY.md).

## Prepare the environment

```sh
git clone https://github.com/id774/e2e-audit.git
cd e2e-audit
npm ci
npx playwright install chromium
```

Node.js 22 or newer is required. The source files are CommonJS modules and run
without a build step.

## Choose the checks

| Command | What it checks | Browser |
|---|---|---|
| `npm run check` | Behavior of E2E Audit and the sample shop server | No |
| `npm run check:package` | Contents of the npm package, and use of the installed command in a temporary project | No |
| `npx playwright test --project lean` | The twelve sample cases with the `lean` method | Chromium |
| `npm run e2e` | The sample cases with all three methods | Chromium |
| `npm run verify:faults` | Detection of each injected fault by each method | Chromium |

- Run `npm run check` for every change to the source.
- Run `npm run check:package` when you change `package.json` or a module that
  the `e2e-audit` command loads.
- Run `npm run e2e` and `npm run verify:faults` when you change the sample
  shop, the cases, the checkout tests, or the measurement code.
- Run the acceptance check below when you change verdicts, statistics, or the
  reports of the benchmark.

## Run the acceptance check

The acceptance check recomputes the results from the raw data and compares them
with `summary.json` and `index.html`. Run these commands in this order. They
take several minutes.

```sh
npm run bench -- --warmup 1 --runs 5 --workers 1 --latency-ms 120
npm run bench -- --warmup 0 --runs 1 --workers 1 --latency-ms 0
npm run verify:faults
node checks/acceptance.cjs
```

Do not change the source between these commands, because the results must come
from the same code. The results are stored in `artifacts/`, which is not
committed. To start a new comparison, rename that directory.

## Try the sample shop

```sh
node app/server.cjs
```

The shop is available at `http://127.0.0.1:4173`. Orders and saved states are
lost when you stop it with Ctrl+C. The Playwright tests start their own server
on a random port for each worker.

The following command fails on purpose, because it injects a fault.

```sh
BUG=coupon npx playwright test --project lean --grep ' C02$'
```

The available faults are listed in
[CONFIGURATION.md](CONFIGURATION.md#environment-variables).

## Continuous integration

The workflow in `.github/workflows/ci.yml` uses Node.js 22.

- For a pull request, it runs `npm run check`, `npm run check:package`, and the
  sample cases with the `lean` method.
- When it is started manually, it runs `npm run check`,
  `npm run check:package`, and the four commands of the acceptance check in the
  order shown above.

Each job writes a summary. A manual run also uploads `index.html` and
`summary.json` without free-form failure messages and keeps them for five days.

## Record a version

- Change the version in `package.json`, both version fields for this package in
  `package-lock.json`, and [VERSIONS](VERSIONS) in the same commit.
- Follow the guidelines at the end of [VERSIONS](VERSIONS).
- Recording a version does not publish it. The maintainer publishes the npm
  package as described in [RELEASING.md](RELEASING.md).

The rules for versions and releases are in
[Section 2.13 of the policy](POLICY.md#213-versioning-and-release-state).

## Maintain source headers

Source files start with a header that describes the file and its own version
history. The required content and the exceptions are defined in
[Section 2.4.3](POLICY.md#243-header-documentation) and
[Section 2.4.4](POLICY.md#244-source-file-versions) of the policy.

## Branches and pull requests

Start a work branch from the current `master`, and propose the change to
`master` of this repository. The rules are in
[Section 1.14](POLICY.md#114-pull-request-scope-and-history) and
[Section 2.14](POLICY.md#214-primary-branch-and-change-integration) of the
policy.
