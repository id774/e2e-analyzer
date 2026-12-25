// Preserve hooks and nested Playwright steps without attachments, cookies or config.
const fs = require('node:fs');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');

function step({ title, category, startTime, duration, location, steps }) {
  return {
    title, category, startTime, duration,
    location: location && { ...location, file: path.relative(process.cwd(), location.file) },
    steps: steps.map(step),
  };
}

function error({ message, value }) {
  const first = stripVTControlCharacters(message ?? value ?? 'Unknown error').split('\n')[0];
  return { message: first.replace(/(?:[A-Z]:)?[/\\][^\s]+/g, '[path]').slice(0, 500) };
}

module.exports = class DoctorReporter {
  specs = [];
  errors = [];
  onError(err) { this.errors.push(error(err)); }
  onTestEnd(test, result) {
    const { status, retry, duration, startTime, steps, errors } = result;
    const projectName = test.parent.project().name;
    const attempt = { status, retry, duration, startTime, steps: steps.map(step), errors: errors.map(error) };
    this.specs.push({
      id: test.id, title: test.title, ok: status === 'passed',
      tests: [{ projectName, expectedStatus: test.expectedStatus, results: [attempt] }],
    });
  }
  onEnd({ status, startTime, duration }) {
    fs.writeFileSync(process.env.DOCTOR_REPORT, JSON.stringify({
      suites: [{ title: 'checkout', specs: this.specs }],
      errors: this.errors, stats: { status, startTime, duration },
    }));
  }
};
