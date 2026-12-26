// Preserve hooks and nested Playwright steps without attachments, cookies or config.
const fs = require('node:fs');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');

function relative(location) {
  return location && { ...location, file: path.relative(process.cwd(), location.file) };
}

function step({ title, category, startTime, duration, location, steps }) {
  return {
    title, category, startTime, duration,
    location: relative(location),
    steps: steps.map(step),
  };
}

function error({ message, value }) {
  const first = stripVTControlCharacters(message ?? value ?? 'Unknown error').split('\n')[0];
  return { message: first.replace(/(?:[A-Z]:)?[/\\][^\s]+/g, '[path]').slice(0, 500) };
}

module.exports = class AnalyzerReporter {
  specs = new Map();
  errors = [];
  constructor({ outputFile } = {}) {
    this.outputFile = process.env.E2E_ANALYZER_REPORT || outputFile || 'analyzer-report.json';
  }
  onError(err) { this.errors.push(error(err)); }
  onTestEnd(test, result) {
    const { status, retry, duration, startTime, steps, errors } = result;
    const attempt = { status, retry, duration, startTime, steps: steps.map(step), errors: errors.map(error) };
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
      suites: [{ title: 'E2E Analyzer', specs: [...this.specs.values()] }],
      errors: this.errors, stats: { status, startTime, duration },
    }));
  }
};
