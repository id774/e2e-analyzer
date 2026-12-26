const { test: base, expect } = require('@playwright/test');
const { once } = require('node:events');
const { createServer } = require('../app/server.cjs');

const test = base.extend({
  shopURL: [async ({ browser }, use) => {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      if (process.env.E2E_ANALYZER_REPORT) {
        require('node:fs').writeFileSync(process.env.E2E_ANALYZER_REPORT + '.version', browser.version());
      }
      await use('http://127.0.0.1:' + server.address().port);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }, { scope: 'worker' }],
  baseURL: async ({ shopURL }, use) => use(shopURL),
});

module.exports = { test, expect };
