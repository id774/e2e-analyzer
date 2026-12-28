// playwright.config.cjs: Playwright configuration of the bundled sample.
//
// Description:
// Defines the slow, lean, and fork projects and selects the reporter.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com

const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  fullyParallel: true,
  timeout: 20000,
  use: { browserName: 'chromium', trace: 'off', screenshot: 'off', video: 'off' },
  projects: ['slow', 'lean', 'fork'].map(name => ({ name })),
  reporter: process.env.E2E_ANALYZER_REPORT
    ? [['./lib/reporter.cjs']]
    : [['list']],
});
