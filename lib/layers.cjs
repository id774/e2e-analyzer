// layers.cjs: Test layer suggestions for assertions.
//
// Description:
// Suggests where each assertion belongs, either with local rules or through
// the OpenAI Decisions API when it is requested explicitly.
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
const { isLayerMatcher, isLayerSignal } = require('./inspect-source.cjs');

const model = 'gpt-6-luna';
const choices = [
  { value: 'unit', description: 'A deterministic computation on plain input. No browser or service behavior to preserve.' },
  { value: 'integration', description: 'Checks an HTTP response, stored state or service side effect.' },
  { value: 'e2e', description: 'The user-visible interaction, rendering, navigation or submission itself matters.' },
  { value: 'split', description: 'A business rule or set of input variants verified via UI. Add lower-level cases and keep a representative browser flow.' },
  { value: 'review', description: 'Insufficient or conflicting evidence. The boundary cannot be identified.' },
];
const batchSize = 24;
const minConfidence = 0.8;

function evidence({ matcher, signals }) {
  if (!isLayerMatcher(matcher) || !Array.isArray(signals) || !signals.every(isLayerSignal))
    throw Error('Unrecognized layer evidence. No request sent.');
  return { matcher, signals: [...new Set(signals)].sort() };
}

function payload(batch) {
  const data = batch.map((item, i) => ({ name: 'check_' + i, ...item }));
  return {
    model,
    input: [{ role: 'user', content: [
      { type: 'input_text', text: 'Review independent Playwright assertion sites. Signals are static hints. Prior actions can belong to setup. dom and http indicate the assertion target. parameterized indicates a loop. Do not infer coverage that is not shown.' },
      { type: 'input_json', data },
    ] }],
    questions: data.map(({ name }) => ({
      type: 'choice', name, choices,
      instructions: 'For ' + name + ' only, which test layer should own this assertion? Preserve browser-specific regressions. Prefer review over guessing.',
    })),
  };
}

async function decide(batch, key, fetchImpl) {
  let response;
  try {
    response = await fetchImpl('https://api.openai.com/v1/decisions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload(batch)),
    });
  } catch { throw Error('OpenAI Decisions request failed or timed out. Use --layers preview to work offline.'); }
  if (!response.ok) throw Error('OpenAI Decisions returned HTTP ' + response.status + '. No recommendations applied.');
  let result;
  try { result = await response.json(); } catch { throw Error('Invalid JSON from OpenAI Decisions.'); }
  if (!Array.isArray(result?.answers)) throw Error('Missing answers from OpenAI Decisions.');
  return batch.map((_, i) => {
    const matches = result.answers.filter(a => a?.name === 'check_' + i);
    if (matches.length !== 1) return null;
    const { type, choice, confidence } = matches[0];
    if (type !== 'choice' || !choices.some(c => c.value === choice) ||
        !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
    return { layer: choice, confidence };
  });
}

function localChoice(s) {
  if (s.has('http')) return 'integration';
  if (s.has('visual') || s.has('url') || s.has('visibility')) return 'e2e';
  if (s.has('dom')) return s.has('total') || s.has('discount') || s.has('shipping') ? 'split' : 'e2e';
  if (s.has('calculation') && !s.has('request')) return 'unit';
  return 'review';
}

// Explanations are local implementation templates. Never emit model-generated code.
function recommendation(layer, s) {
  const money = s.has('total') || s.has('discount') || s.has('shipping');
  switch (layer) {
    case 'split':
      return {
        reason: 'The rendered result and the rule producing it can regress independently.',
        task: 'Keep a browser path that submits real inputs. Extract the rule and add table-driven tests before reducing any variants.',
        example: money ? 'Check valid, invalid and absent discounts with known totals. Submit a valid code in the UI and verify the displayed total.'
          : 'Test boundary inputs and expected outputs directly, then verify one complete user action and its visible outcome.',
      };
    case 'unit':
      return {
        reason: 'This check appears to exercise a deterministic calculation.',
        task: 'Isolate the calculation. Copy the expected results into independent fixtures and verify that a broken rule fails.',
        example: money ? 'Test quantity, discount and shipping boundaries with fixed expected totals.'
          : 'For each input and expected value, assert that the function returns the expected value, including a boundary case.',
      };
    case 'integration':
      return {
        reason: 'The outcome depends on service or persisted state.',
        task: 'Exercise the service with an isolated fixture. Verify the response and resulting state, including a rejected input.',
        example: s.has('order') || s.has('payment') ? 'Assert one stored order after acceptance and none after rejection.'
          : 'Send a valid request and a rejected request. Assert the latter leaves the fixture unchanged.',
      };
    case 'e2e':
      return {
        reason: 'Direct calls can bypass a broken browser interaction.',
        task: 'Retain a browser test through the actual UI. Assert the user-visible outcome after the action.',
        example: s.has('url') ? 'Follow the link and verify both the destination and a visible page heading.'
          : 'Break the form binding or navigation in a test fixture and verify that the browser test catches it.',
      };
    default:
      return {
        reason: 'Insufficient evidence for a safe recommendation.',
        task: 'Keep the test. Trace the assertion through its helpers before changing its coverage.',
        example: 'Identify a regression this check catches and demonstrate it with a failing test.',
      };
  }
}

async function analyzeLayers(assertions, mode, { key = process.env.OPENAI_API_KEY, fetchImpl = globalThis.fetch, includeRaw = false } = {}) {
  if (!['preview', 'openai'].includes(mode)) throw Error('--layers must be preview or openai.');
  const online = mode === 'openai';
  if (online && !key?.trim()) throw Error('Set OPENAI_API_KEY or use --layers preview for local suggestions.');
  const inputs = assertions.map(evidence);
  const unique = new Map(inputs.map(item => [JSON.stringify(item), item]));
  const groups = [...unique.values()];
  const answers = [];
  let requests = 0;
  if (online) {
    for (let i = 0; i < groups.length; i += batchSize) {
      answers.push(...await decide(groups.slice(i, i + batchSize), key.trim(), fetchImpl));
      requests++;
    }
  }
  const index = new Map([...unique.keys()].map((k, i) => [k, i]));
  const rows = assertions.map((item, i) => {
    const s = new Set(inputs[i].signals);
    const answer = answers[index.get(JSON.stringify(inputs[i]))];
    let layer = online ? answer?.layer : localChoice(s);
    let reason;
    if (online && !answer) reason = 'Missing, refused or invalid decision.';
    else if (online && answer.confidence < minConfidence) reason = 'Decision confidence below ' + minConfidence + '.';
    else if (layer === 'unit' && (!s.has('calculation') || ['dom', 'http', 'url', 'visual', 'visibility'].some(k => s.has(k))))
      reason = 'A pure calculation could not be isolated from this assertion.';
    else if (layer === 'integration' && !s.has('http') && !s.has('request'))
      reason = 'No service boundary was observed.';
    if (reason) layer = 'review';
    const plan = recommendation(layer, s);
    return { ...item, ...(includeRaw && online ? { rawChoice: answer?.layer ?? null } : {}), layer, confidence: answer?.confidence ?? null, ...plan, reason: reason || plan.reason };
  });
  return { mode, model: online ? model : null, requests, rows };
}
module.exports = { analyzeLayers };
