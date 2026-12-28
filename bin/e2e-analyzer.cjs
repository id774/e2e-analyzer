#!/usr/bin/env node
// e2e-analyzer.cjs: Entry point of the e2e-analyzer command.
//
// Description:
// Passes the command line arguments to the source and report scan.
//
// Usage:
// node bin/e2e-analyzer.cjs [directory] [options]
//
// Requirements:
// Node.js 22 or newer, and the dependencies installed by npm ci.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.0 2026-12-28
//      Initial release.

'use strict';
require('../lib/scan.cjs').run(process.argv.slice(2));
