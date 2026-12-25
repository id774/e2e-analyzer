const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  fullyParallel: true,
  timeout: 20000,
  use: { browserName: 'chromium', trace: 'off', screenshot: 'off', video: 'off' },
  projects: ['slow', 'lean', 'fork'].map(name => ({ name })),
  reporter: process.env.DOCTOR_REPORT
    ? [['./lib/reporter.cjs']]
    : [['list']],
});
