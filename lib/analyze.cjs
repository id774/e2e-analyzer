// analyze.cjs: Timing analysis of a recorded Playwright run.
//
// Description:
// Finds fixed waits, shared setup hooks, shared opening steps, slow tests,
// and the first failure in a report.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.1 2026-12-29
//      Distinguish setup hooks that were not recorded from an empty list. Accept
//      a run without tests, count every fixed wait in a named step, and remove
//      the values of more secrets. Leave out a beforeAll hook with its own title.
// v1.0 2026-12-28
//      Initial release.

'use strict';

const { stripVTControlCharacters } = require('node:util');
const { win32 } = require('node:path');
const { primaryError } = require('./inspect-results.cjs');

// A missing observation is different from an observed duration of zero.
const ms = n => Number.isFinite(n) && n >= 0 ? n : null;
const add = (a = 0, b) => a === null || b === null ? null : a + b;
const subtract = (a, b) => a === null || b === null ? null : ms(a - b);

function label(value) {
  return stripVTControlCharacters(String(value ?? '')).split(/[\r\n]/)[0]
    .replace(/(?<![\w.])(?:[A-Za-z]:)?[\\/](?:[^\s\\/]+[\\/])+([^\s\\/]+)/g, '$1')
    .replace(/\S+@\S+\.\S+/g, '[email]')
    .replace(/(?<![\w-])(?=[\w-]*(?:token|password|secret|cookie|authorization|api[_-]?key))([\w-]+)["'`]*\s*[:=].*/ig, '$1=[redacted]')
    .slice(0, 240);
}

function* specs(suites) {
  if (!Array.isArray(suites)) throw new Error('Invalid Playwright JSON report: suites must be an array');
  for (const suite of suites) {
    if (suite.specs !== undefined && !Array.isArray(suite.specs)) throw new Error('Invalid Playwright JSON report: specs must be an array');
    yield* suite.specs ?? [];
    yield* specs(suite.suites ?? []);
  }
}

function count(map, key, metadata, durationMs) {
  const item = map.get(key) ?? { ...metadata, count: 0, durationMs: 0 };
  item.count++;
  item.durationMs = add(item.durationMs, durationMs);
  map.set(key, item);
}

const timeout = /^(?:page\.)?waitForTimeout(?:\(\s*(\d+(?:\.\d+)?)\s*\))?$|^Wait for timeout(?: (\d+)ms)?$/i;

const blank = () => ({ sites: new Map(), steps: new Map(), configured: 0, waitMs: 0, calls: 0 });

function position(loc) {
  return {
    file: loc?.file ? label(win32.isAbsolute(loc.file) ? win32.basename(loc.file) : loc.file) : null,
    line: ms(loc?.line),
    column: ms(loc?.column)
  };
}

function recordWait(step, match, state) {
  // A named test.step may enclose the API events. Prefer the actual call sites.
  const enclosed = step.steps?.filter(s => s.category === 'pw:api' && timeout.test(s.title)) ?? [];
  // One name does not state how the time is divided among several calls.
  const configured = enclosed.length > 1 ? null : ms(Number(match[1] ?? match[2]));
  let total = 0;
  for (const call of enclosed.length ? enclosed : [step]) {
    const site = { ...position(call.location ?? step.location), ms: configured };
    const measured = ms(call.duration);
    count(state.sites, JSON.stringify(site), site, measured);
    state.configured = add(state.configured, site.ms);
    state.waitMs = add(state.waitMs, measured);
    state.calls++;
    total = add(total, measured);
  }
  return total;
}

function inspect(steps, state, sequence, root = true) {
  if (!Array.isArray(steps)) throw new Error('Invalid Playwright JSON report: steps must be an array');
  let waits = 0, accounted = 0;
  for (const step of steps) {
    const { category, title } = step;
    const duration = ms(step.duration);
    const business = (!category || category === 'test.step') && typeof title === 'string';
    const match = (business || category === 'pw:api') && timeout.exec(title);
    if (match) {
      const measured = recordWait(step, match, state);
      waits = add(waits, measured);
      accounted = add(accounted, measured);
      continue;
    }

    const nested = inspect(step.steps ?? [], state, sequence, false);
    waits = add(waits, nested.waits);
    const net = subtract(duration, nested.waits);
    if (business) {
      // Exclusive durations keep nested business steps and waits out of their parent.
      count(state.steps, title, { title: label(title) }, subtract(duration, nested.accounted));
      if (root) sequence.push({ title, durationMs: net });
    }
    accounted = add(accounted, business ? duration : nested.accounted);
    if (root && category === 'hook' && /^before/i.test(title)) {
      state.setup = add(state.setup, net);
    } else if (root && (business || category === 'pw:api' || category === 'expect')) {
      state.body = add(state.body, net);
    }
  }
  return { waits, accounted };
}

// Pick the prefix that accounts for the most time, so one early-diverging test
// does not shorten it for the rest. Ties go to the longer prefix.
function bestPrefix(sequences) {
  let best = null;
  const pending = [{ members: sequences, length: 0, durationMs: 0 }];
  while (pending.length) {
    const { members, length } = pending.pop();
    const next = Map.groupBy(members.filter(s => s.length > length), s => s[length].title);
    for (const group of next.values()) {
      if (group.length < 2) continue;
      let durationMs = 0;
      for (const s of group) for (const step of s.slice(0, length + 1)) durationMs = add(durationMs, step.durationMs);
      const candidate = { members: group, length: length + 1, durationMs };
      const gain = (durationMs ?? 0) - (best?.durationMs ?? 0);
      if (!best || gain > 0 || (gain === 0 && candidate.length > best.length)) best = candidate;
      pending.push(candidate);
    }
  }
  return best;
}

// Each test contributes to at most one prefix, so durations are never counted twice.
// The last business step is already reserved as the scenario's own assertion/action.
function prefixes(groups) {
  const result = [];
  for (const { project, sequences } of groups.values()) {
    let rest = sequences;
    for (let best; (best = bestPrefix(rest));) {
      const { members, length, durationMs } = best;
      result.push({ project, steps: members[0].slice(0, length).map(s => label(s.title)), count: members.length, durationMs });
      const covered = new Set(members);
      rest = rest.filter(s => !covered.has(s));
    }
  }
  return result.sort((a, b) => b.durationMs - a.durationMs);
}

// Playwright nests each user hook, with its call site, under "Before Hooks".
function collectHooks(steps, hooks, project) {
  for (const root of steps) {
    if (root.category !== 'hook' || !/^before/i.test(root.title)) continue;
    for (const hook of root.steps ?? []) {
      // beforeAll already runs once per worker.
      if (hook.category !== 'hook' || !hook.location || (hook.kind ? hook.kind === 'beforeAll' : /^beforeAll hook/.test(hook.title))) continue;
      // Fixtures first used here (browser launch, page) are nested too, but are not the hook's work.
      const children = hook.steps ?? [];
      let excluded = inspect(children.filter(s => s.category !== 'fixture'), blank(), []).waits;
      for (const s of children) if (s.category === 'fixture') excluded = add(excluded, ms(s.duration));
      const site = { project, ...position(hook.location) };
      count(hooks, JSON.stringify(site), site, subtract(ms(hook.duration), excluded));
    }
  }
}

function analyze(report) {
  const state = blank();
  const groups = new Map(), hooks = new Map(), seen = new Set(), slowest = [], failures = [];
  let tests = 0, attempts = 0, retries = 0, skipped = 0, testMs = 0, complete = true;
  for (const spec of specs(report?.suites)) {
    if (!Array.isArray(spec.tests) || !spec.tests.length) throw new Error('Invalid Playwright JSON report: missing tests');
    for (const test of spec.tests) {
      const { results } = test;
      if (!Array.isArray(results)) throw new Error('Invalid Playwright JSON report: results must be an array');
      const project = label(test.projectName ?? test.projectId);
      const title = label(spec.title);
      const key = JSON.stringify([test.projectId ?? project, spec.id]);
      if (spec.id && seen.has(key)) throw new Error('Invalid Playwright JSON report: duplicate spec ID in one project');
      seen.add(key);
      tests++;
      attempts += results.length;
      retries += Math.max(0, results.length - 1);
      if (!results.length || results.at(-1).status === 'skipped') skipped++;
      let durationMs = 0;
      for (const result of results) {
        if (!result.status) throw new Error('Invalid Playwright JSON report: an attempt has no status');
        if (result.status === 'skipped') continue;
        durationMs = add(durationMs, ms(result.duration));
        testMs = add(testMs, ms(result.duration));
        // A test marked with test.fail() is expected to fail, and passing is its failure.
        if (result.status !== (test.expectedStatus ?? 'passed')) {
          const message = result.status === 'passed' ? 'Unexpected pass'
            : label(primaryError(result)?.message ?? result.status);
          failures.push({ title, project, message, time: Date.parse(result.startTime) + result.duration });
        }
        if (!result.steps?.some(s => s.category)) complete = false;
        const sequence = [];
        inspect(result.steps ?? [], state, sequence);
        if (result !== results.at(-1)) continue;
        slowest.push({ title, project, durationMs });
        collectHooks(result.steps ?? [], hooks, project);
        sequence.pop();
        if (!sequence.length) continue;
        const groupId = JSON.stringify([project, sequence[0].title]);
        const group = groups.get(groupId) ?? { project, sequences: [] };
        group.sequences.push(sequence);
        groups.set(groupId, group);
      }
    }
  }
  // A run that fails before its first test records only the runner error.
  if (!tests && !report.errors?.length) throw new Error('Invalid Playwright JSON report: no tests to analyze');
  if (!slowest.length) complete = false;
  const first = failures.sort((a, b) => a.time - b.time)[0];
  let firstFailure = first ? { title: first.title, project: first.project, message: first.message } : null;
  if (!firstFailure && report.errors?.length) {
    firstFailure = { title: 'Playwright', project: '', message: label(report.errors[0].message ?? report.errors[0].value) };
  }
  const candidates = prefixes(groups);
  const sharedHooks = complete || hooks.size
    ? [...hooks.values()].filter(h => h.count > 1).sort((a, b) => b.durationMs - a.durationMs) : null;
  const waits = {
    count: complete || state.calls ? state.calls : null,
    configuredMs: complete || state.calls ? state.configured : null,
    measuredMs: complete || state.calls ? state.waitMs : null,
    locations: Array.from(state.sites.values(), ({ durationMs, ...site }) => ({ ...site, measuredMs: durationMs }))
  };
  const findings = [];
  if (waits.count) findings.push({
    evidence: `Fixed waits observed: ${waits.count}${waits.measuredMs == null ? '' : ` (measured total: ${waits.measuredMs} ms)`}`,
    recommendation: 'Wait for a visible state or a response instead of a fixed delay.',
    risk: 'Check that the state is still judged correctly on a slow network or during rendering.'
  });
  for (const hook of sharedHooks ?? []) findings.push({
    evidence: `The setup hook at ${[hook.file, hook.line].filter(Boolean).join(':')} ran for ${hook.count} tests`,
    recommendation: 'If the hook gives the same result each time, such as a login, consider reusing the prepared state with storageState or a similar mechanism.',
    risk: 'Check that no test changes the prepared state and that another test can still detect a defect in the setup itself.'
  });
  for (const candidate of candidates) findings.push({
    evidence: `${candidate.steps.join(' → ')} is shared by ${candidate.count} tests`,
    recommendation: 'Confirm that the operations and inputs match, then consider reusing the prepared state.',
    risk: 'Matching names do not justify skipping an operation. Check that the state is independent and that a full walkthrough still detects defects.'
  });
  slowest.sort((a, b) => (b.durationMs ?? -1) - (a.durationMs ?? -1));
  if (slowest[0]?.durationMs != null) findings.push({
    evidence: `The slowest test is ${slowest[0].title} (${slowest[0].durationMs} ms across all attempts)`,
    recommendation: 'Investigate the slow operations and retries.',
    risk: 'With parallel workers, the sum of test durations differs from the elapsed time.'
  });
  return {
    tests, attempts, skipped, retries, wallMs: ms(report.stats?.duration), testMs,
    setupMs: state.setup ?? null, bodyMs: state.body ?? null,
    waitMs: waits.measuredMs, waits, steps: [...state.steps.values()],
    prefixes: candidates, sharedHooks, slowest: slowest.slice(0, 5), firstFailure, findings
  };
}

module.exports = { analyze };
