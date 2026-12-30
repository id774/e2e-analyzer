#!/usr/bin/env node
// e2e-audit.cjs: Entry point of the e2e-audit command.
//
// Description:
// Passes the command line arguments to the source and report scan, and reports
// a missing parser.
//
// Usage:
// node bin/e2e-audit.cjs [directory] [options]
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Rename the command and this file to e2e-audit.
// v1.1 2026-12-29
//      Return exit code 2 with an instruction when the parser is missing.
// v1.0 2026-12-28
//      Initial release.

'use strict';
let command;
try { command = require('../lib/scan.cjs'); }
catch (err) {
  // Only a missing parser has a known remedy. Any other failure to load is a defect.
  if (err.code !== 'MODULE_NOT_FOUND' || !err.message.startsWith("Cannot find module '@babel/parser'")) throw err;
  process.exitCode = 2;
  console.error('E2E Audit: @babel/parser is not installed. Run npm ci --omit=dev in the directory of E2E Audit.');
}
command?.run(process.argv.slice(2));
