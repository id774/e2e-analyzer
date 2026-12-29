# Getting Started

This guide leads from a clone of the repository to the report of the bundled
demo. Follow the steps in order.

## Before you start

You need Git, Node.js 22 or newer, and npm. The demo is intended for macOS and
Linux.

## 1. Clone the repository

```sh
git clone https://github.com/id774/e2e-analyzer.git
cd e2e-analyzer
```

Run all later commands in this directory.

## 2. Install the dependencies

```sh
npm ci
```

npm installs the versions that are recorded in `package-lock.json` and finishes
without an error.

## 3. Scan the repository

```sh
node bin/e2e-analyzer.cjs --no-report
```

The command reads the sample tests without running them. It reports two
warnings.

- `fixed-wait` points at the intentional wait of 400 ms in
  `tests/checkout.spec.cjs`.
- A scope warning for `playwright.config.cjs` states that the selection of
  files is approximate, because the configuration builds its projects
  dynamically.

The section `Configuration review` shows three settings. They are advice and are
not counted as warnings.

- `forbidOnly` is not set in `playwright.config.cjs`.
- `workers` is 1, because the benchmark runs one test at a time by default.
- `trace` is shown as `unknown`. It is set to `off`, but the scan cannot read
  the projects, which could set another value.

## 4. Install Chromium

```sh
npx playwright install chromium
```

Playwright downloads the browser that matches its version. If Linux also needs
system packages, use this command instead.

```sh
npx playwright install --with-deps chromium
```

## 5. Run the checks

```sh
npm run check
```

These tests check the analyzer itself and do not need a browser. The summary at
the end shows `fail 0`.

## 6. Run the demo

```sh
npm run demo
```

The demo runs the twelve sample cases once with each of the methods `slow`,
`lean`, and `fork`. Each line of progress ends with `exit=0`. The command then
prints the elapsed time of each method and the path of the report.

The demo does not run the fault verification, so the output shows `not run` for
the fault tests. The times are for reference only, because each method runs
once.

## 7. Open the report

Open `artifacts/latest/index.html` in a browser. The page shows the elapsed
times, the fixed waits, and the shared operations of each method. It can be
read offline. The same data is in `artifacts/latest/summary.json`.

## Next steps

- [USER_GUIDE.md](USER_GUIDE.md) explains how to diagnose your own project.
- [CONFIGURATION.md](CONFIGURATION.md) lists all options and default values.
- [DEVELOPMENT.md](DEVELOPMENT.md) describes the full benchmark and the checks
  for changes to this repository.
