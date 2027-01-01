# Getting Started

This guide has two independent parts. The first part scans your own project with
the command from npm. The second part runs the bundled demo from a clone of the
repository.

## Scan your own project

You need Node.js 22 or newer, npm, and a project that contains Playwright tests.
Follow the steps in order.

### 1. Install the command

Run this command in the directory that contains the `package.json` file of your
project.

```sh
npm install --save-dev e2e-audit
```

### 2. Scan the project

Run this command in the same directory.

```sh
npx --no -- e2e-audit .
```

The command reads the source and does not run your tests. As an example, this
test in `e2e/cart.spec.ts` can pass even when the item was not added, because
the assertion is not awaited.

```ts
import { test, expect } from '@playwright/test';

test('adds an item to the cart', async ({ page }) => {
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Add' }).click();
  await page.waitForTimeout(500);
  expect(page.getByText('1 item')).toBeVisible();
});
```

For a project that contains only this test and a Playwright configuration, the
output includes these lines.

```text
1 test file · 1 static test declaration · 1 config
1 error · 1 warning · 0 notes

[error] missing-await × 1  Add await. The test can end before this call finishes, and a failure can be missed.
  e2e/cart.spec.ts:7:3
[warning] fixed-wait × 1  Wait for a visible result or a specific response instead of sleeping.
  e2e/cart.spec.ts:6:9  500 ms
```

### 3. Read the result

- The first of these lines shows which files and tests the command found. Check
  that the number of test files matches your project.
- The second one shows the number of findings for each severity.
- Each finding shows its rule, a suggestion, and the file, line, and column. In
  the example, `missing-await` points at the assertion in line 7, which is not
  awaited. `fixed-wait` points at the wait of 500 ms in line 6.

The command ends with exit code 0 even when there are findings, unless you set a
threshold with `--fail-on`. If it ends with an error message, see
[When something fails](USER_GUIDE.md#when-something-fails).

The [user guide](USER_GUIDE.md#read-the-findings) explains all findings.

## Run the bundled demo

This part leads from a clone of the repository to the report of the demo. Follow
the steps in order. You need Git, Node.js 22 or newer, and npm. The demo is
intended for macOS and Linux.

### 1. Clone the repository

```sh
git clone https://github.com/id774/e2e-audit.git
cd e2e-audit
```

Run all later commands in this directory.

### 2. Install the dependencies

```sh
npm ci
```

npm installs the versions that are recorded in `package-lock.json` and finishes
without an error.

### 3. Scan the repository

```sh
node bin/e2e-audit.cjs --no-report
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

### 4. Install Chromium

```sh
npx playwright install chromium
```

Playwright downloads the browser that matches its version. If Linux also needs
system packages, use this command instead.

```sh
npx playwright install --with-deps chromium
```

### 5. Run the checks

```sh
npm run check
```

These tests check E2E Audit itself and do not need a browser. The summary at
the end shows `fail 0`.

### 6. Run the demo

```sh
npm run demo
```

The demo runs the twelve sample cases once with each of the methods `slow`,
`lean`, and `fork`. Each line of progress ends with `exit=0`. The command then
prints the elapsed time of each method and the path of the report.

The demo does not run the fault verification, so the output shows `not run` for
the fault tests. The times are for reference only, because each method runs
once.

### 7. Open the report

Open `artifacts/latest/index.html` in a browser. The page shows the elapsed
times, the fixed waits, and the shared operations of each method. It can be
read offline. The same data is in `artifacts/latest/summary.json`.

## Next steps

- [USER_GUIDE.md](USER_GUIDE.md) explains how to diagnose your own project.
- [CONFIGURATION.md](CONFIGURATION.md) lists all options and default values.
- [DEVELOPMENT.md](DEVELOPMENT.md) describes the full benchmark and the checks
  for changes to this repository.
