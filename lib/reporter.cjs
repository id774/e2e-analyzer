// reporter.cjs: Playwright reporter that keeps hooks and steps.
//
// Description:
// Records each attempt with its nested steps and shortened error messages,
// without attachments, cookies, or configuration.
//
// Usage:
// npx playwright test --reporter=list,<path to lib/reporter.cjs>
//
// Requirements:
// Node.js 22 or newer. A project that uses Playwright.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-audit
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.2 2026-12-31
//      Read the output path from E2E_AUDIT_REPORT, write e2e-audit-report.json by
//      default, and use the name E2E Audit in the recorded report.
// v1.1 2026-12-29
//      Keep the comment and the strict locator violation that Playwright adds to
//      the message of a failure, and record the kind of each hook.
// v1.0 2026-12-28
//      Initial release.

// Preserve hooks and nested Playwright steps without attachments, cookies or config.
const fs = require('node:fs');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');

function relative(location) {
  return location && { ...location, file: path.relative(process.cwd(), location.file) };
}

// Playwright keeps the kind of a hook, such as beforeAll, in the suites of a test. The title of a step
// does not show it when the hook has a title of its own. A helper can register hooks of several kinds
// at one position, so the kind stays unknown when the title does not tell them apart.
function hookKind(test, { title, category, location }) {
  if (category !== 'hook' || !location) return;
  const kinds = new Set();
  for (let suite = test.parent; suite; suite = suite.parent) for (const hook of suite._hooks ?? []) {
    const { file, line, column } = hook.location;
    if (hook.title === title && file === location.file && line === location.line && column === location.column) kinds.add(hook.type);
  }
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

function step(test, item) {
  const { title, category, startTime, duration, location, steps } = item;
  return {
    title, category, kind: hookKind(test, item), startTime, duration,
    location: relative(location),
    steps: steps.map(child => step(test, child)),
  };
}

// Besides the first line, keep only the lines that name the assertion, the locator and the time limit.
// The diagnosis needs them to group failures in the same way as the Playwright JSON report.
const details = [/^expect\(/, /^Error: strict mode violation:/, /^Locator:\s/, /^\s*-\s*waiting for (?:getBy\w+|locator)\(/, /^Timeout:\s/];

function error({ message, value, location }) {
  const [first, ...rest] = stripVTControlCharacters(message ?? value ?? 'Unknown error').split('\n');
  const lines = [first.replace(/(?:[A-Z]:)?(?!\/\/(?:\s|$))[/\\][^\s]+/g, '[path]'),
    ...details.map(pattern => rest.find(line => pattern.test(line))).filter(Boolean)];
  return { message: lines.map(line => line.slice(0, 500)).join('\n'), location: relative(location) };
}

module.exports = class E2EAuditReporter {
  specs = new Map();
  errors = [];
  constructor({ outputFile } = {}) {
    this.outputFile = process.env.E2E_AUDIT_REPORT || outputFile || 'e2e-audit-report.json';
  }
  onError(err) { this.errors.push(error(err)); }
  onTestEnd(test, result) {
    const { status, retry, duration, startTime, steps, errors } = result;
    const attempt = { status, retry, duration, startTime, steps: steps.map(item => step(test, item)), errors: errors.map(error) };
    // Called once per attempt. Retries belong to the same spec, as in Playwright JSON.
    let spec = this.specs.get(test.id);
    if (!spec) {
      const projectName = test.parent.project().name;
      spec = {
        id: test.id, title: test.title, ...relative(test.location),
        tests: [{ projectName, expectedStatus: test.expectedStatus, results: [] }],
      };
      this.specs.set(test.id, spec);
    }
    spec.ok = test.ok();
    spec.tests[0].results.push(attempt);
  }
  onEnd({ status, startTime, duration }) {
    fs.mkdirSync(path.dirname(path.resolve(this.outputFile)), { recursive: true });
    fs.writeFileSync(this.outputFile, JSON.stringify({
      suites: [{ title: 'E2E Audit', specs: [...this.specs.values()] }],
      errors: this.errors, stats: { status, startTime, duration },
    }));
  }
};
