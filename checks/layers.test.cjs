// layers.test.cjs: Tests of the layer decisions.
//
// Description:
// Verifies the local rules and the handling of simulated API responses.
//
// Usage:
// npm run check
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
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeLayers } = require('../lib/layers.cjs');
const { spawnSync } = require('node:child_process');
const input = (signals, line = 1) => ({ file: 'PRIVATE.spec.js', line, column: 5, matcher: 'toBe', signals });
const ui = input(['click', 'dom', 'total']);
const unit = input(['calculation'], 3);
const api = input(['http', 'request'], 5);
const choice = (id, value, confidence = 0.93) => ({ name: 'check_' + id, type: 'choice', choice: value, confidence });
const mock = answers => ({ key: 'secret', fetchImpl: async () => ({ ok: true, json: async () => ({ answers }) }) });

test('preview is offline and separate from classifier results', async () => {
  const result = await analyzeLayers([ui, api, unit, input(['dom','visibility']), input([])], 'preview',
    { key: 'secret', fetchImpl: () => assert.fail() });
  assert.equal(result.requests, 0);
  assert.equal(result.model, null);
  assert.deepEqual(result.rows.map(r => r.layer), ['split','integration','unit','e2e','review']);
  assert.ok(result.rows.every(r => r.confidence === null && r.example && r.task && r.reason));
});

test('OpenAI choice answers match by name, deduplicate evidence and preserve local locations', async () => {
  const params = mock([choice(2,'integration'), choice(1,'unit'), choice(0,'split')]);
  const result = await analyzeLayers([ui, unit, api, input(['dom','total','click'],42)], 'openai', {
    key: params.key, fetchImpl: async (url, init) => {
      assert.equal(url,'https://api.openai.com/v1/decisions');
      assert.equal(init.method,'POST');
      assert.equal(init.redirect,'error');
      assert.equal(init.headers.Authorization,'Bearer secret');
      assert.doesNotMatch(init.body,/PRIVATE|secret|\.spec|column/);
      const { model, questions, input } = JSON.parse(init.body);
      assert.equal(model,'gpt-6-luna');
      assert.equal(questions.length,3);
      assert.deepEqual(questions.map(q => q.name),['check_0','check_1','check_2']);
      assert.ok(questions.every(q => q.type === 'choice' && q.choices.length === 5));
      const { type, data } = input[0].content[1];
      assert.equal(type,'input_json');
      assert.deepEqual(data[0],{name:'check_0',matcher:'toBe',signals:['click','dom','total']});
      return params.fetchImpl();
    }
  });
  assert.deepEqual(result.rows.map(r => r.layer),['split','unit','integration','split']);
  assert.equal(result.rows[3].line,42);
  assert.equal(result.requests,1);
});

test('no automatic downgrade on refusal, contradiction, missing or low confidence answers', async () => {
  for (const answers of [[],[choice(0,'e2e',0.79)],[choice(0,'unit')],[choice(0,'e2e',2)],
    [choice(0,'unknown')],[choice(0,'e2e'),choice(0,'split')],[{ name:'check_0', type:'refusal' }]]) {
    const result=await analyzeLayers([ui],'openai',mock(answers));
    assert.equal(result.rows[0].layer,'review');
  }
  const empty=await analyzeLayers([],'openai',mock([]));
  assert.equal(empty.requests,0);
});

test('reject unknown evidence before sending anything and keep errors free of raw credentials',async () => {
  let network = 0;
  const options = {key:'secret',fetchImpl:async()=>{network++; throw Error('secret')}};
  for (const x of [input(['PRIVATE']),{...ui,matcher:'PRIVATE'}])
    await assert.rejects(analyzeLayers([ui,x],'openai',options),/Unrecognized/);
  assert.equal(network,0);
  await assert.rejects(analyzeLayers([ui],'openai',options), e=>!e.message.includes('secret'));
  await assert.rejects(analyzeLayers([ui],'openai',{key:'secret',fetchImpl:async()=>({ok:false,status:401})}),/HTTP 401/);
  await assert.rejects(analyzeLayers([ui],'openai',mock(undefined)),/Missing answers/);
});

test('CLI only uses network when opted in and never silently fakes OpenAI answers',()=>{
  const cli = require.resolve('../bin/e2e-analyzer.cjs');
  const run = (...args) => spawnSync(process.execPath,[cli,'--no-report','--json',...args],
    {encoding:'utf8',cwd:require('node:path').resolve(__dirname,'..'),env:{...process.env,OPENAI_API_KEY:''}});
  assert.equal(JSON.parse(run().stdout).layers,undefined);
  const offline=run('--layers','preview');
  assert.equal(offline.status,0,offline.stderr);
  const {layers}=JSON.parse(offline.stdout);
  assert.ok(layers.rows.some(r=>r.matcher==='CHECK_TOTAL' && r.layer==='split'));
  const failed=run('--layers','openai');
  assert.equal(failed.status,2);
  assert.match(failed.stderr,/OPENAI_API_KEY/);
  assert.equal(run('--layers','invalid').status,2);
});
