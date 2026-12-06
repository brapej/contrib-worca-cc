// test/gateway-fronts.test.mjs — the gateway's fronts beyond Anthropic Messages (the harness contract, step 9): a CLI
// that speaks OpenAI chat completions, OpenAI Responses or Gemini reaches a catalog entry's provider through worca's
// bridge, with tool calls, streamed and not. Simulated end to end: a stand-in OpenAI chat provider behind the bridge,
// each front driven by plain HTTP as its CLI would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addGlobalModel, updateProvider } from '../src/core/settings.mjs';
import { startBridge, stopBridge, bridgeSecret } from '../src/core/bridge/server.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { chatToNeutral } from '../src/core/bridge/fronts/openai-chat.mjs';
import { responsesToNeutral } from '../src/core/bridge/fronts/openai-responses.mjs';
import { geminiToNeutral } from '../src/core/bridge/fronts/gemini.mjs';
import { toAnthropicRequest, AnthropicReader } from '../src/core/bridge/neutral.mjs';

const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
const seen = [];
let mode = 'text';
let upstream; let port;

function sse(res, chunks) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

before(async () => {
  const home = await mkdtemp(join(tmpdir(), 'worca-gw-home-'));
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_HOME = await mkdtemp(join(tmpdir(), 'worca-gw-whome-'));
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  upstream = http.createServer((req, res) => {
    let s = ''; req.on('data', (c) => { s += c; });
    req.on('end', () => {
      const body = JSON.parse(s || '{}');
      if (req.url.endsWith('/v1/messages')) {
        // A stand-in Anthropic provider: one JSON body, which the core passes through as written.
        res.writeHead(200, { 'content-type': 'application/json' });
        if (body.messages[0].content[0].text === 'garble') return res.end('not json');
        return res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-up', content: [{ type: 'text', text: 'PÖNG' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } }));
      }
      seen.push(body);
      if (mode === 'tool') {
        const tool = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] } }] };
        const end = { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 7, completion_tokens: 3 } };
        if (body.stream) return sse(res, [tool, end]);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
      }
      if (body.stream) return sse(res, [{ choices: [{ delta: { content: 'PO' } }] }, { choices: [{ delta: { content: 'NG' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }]);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  await updateProvider('openai', { apiKey: 'sk-up', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1` });
  await addGlobalModel({ id: 'gw-model', upstream: { provider: 'openai', api: 'openai-chat', model: 'up-model' } });
  await updateProvider('anthropic', { apiKey: 'sk-ant-up', baseUrl: `http://127.0.0.1:${upstream.address().port}` });
  await addGlobalModel({ id: 'gw-ant', upstream: { provider: 'anthropic', api: 'anthropic', model: 'claude-up' } });
  ({ port } = await startBridge());
});

after(async () => {
  await stopBridge();
  await new Promise((r) => upstream.close(r));
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_HOME', prev.WORCA_HOME], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  _resetForTests();
});

const call = async (path, body, headers = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/m/gw-model${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bridgeSecret()}`, ...headers }, body: JSON.stringify(body) });
  return { status: res.status, type: res.headers.get('content-type') || '', text: await res.text() };
};
const events = (text) => text.split('\n\n').map((f) => f.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean).map((l) => l.slice(6)).filter((d) => d !== '[DONE]').map((d) => JSON.parse(d));

test('OpenAI chat front: a plain answer, streamed and whole; a tool call with its arguments', async () => {
  mode = 'text';
  const whole = await call('/v1/chat/completions', { model: 'x', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'ping' }] });
  assert.equal(whole.status, 200);
  const body = JSON.parse(whole.text);
  assert.equal(body.choices[0].message.content, 'PONG');
  assert.equal(body.choices[0].finish_reason, 'stop');
  assert.deepEqual(body.usage, { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
  assert.equal(seen.at(-1).model, 'up-model', 'the provider gets the entry\'s own model');
  const streamed = await call('/v1/chat/completions', { model: 'x', stream: true, messages: [{ role: 'user', content: 'ping' }] });
  assert.match(streamed.type, /text\/event-stream/);
  assert.equal(events(streamed.text).map((e) => e.choices[0].delta.content || '').join(''), 'PONG');
  assert.ok(streamed.text.trim().endsWith('data: [DONE]'));
  mode = 'tool';
  const tools = [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
  const tc = await call('/v1/chat/completions', { model: 'x', stream: true, tools, messages: [{ role: 'user', content: 'read a.js' }] });
  const deltas = events(tc.text).flatMap((e) => e.choices[0].delta.tool_calls || []);
  assert.equal(deltas[0].function.name, 'read_file');
  assert.equal(deltas.map((d) => d.function.arguments || '').join(''), '{"path":"a.js"}');
  assert.equal(events(tc.text).at(-1).choices[0].finish_reason, 'tool_calls');
  assert.equal(seen.at(-1).tools[0].function.name, 'read_file', 'the tool reached the provider');
});

test('OpenAI Responses front: output text, a function call, and the stream\'s completed event', async () => {
  mode = 'text';
  const whole = JSON.parse((await call('/v1/responses', { model: 'x', instructions: 'S', input: 'ping' })).text);
  assert.equal(whole.status, 'completed');
  assert.equal(whole.output[0].content[0].text, 'PONG');
  const streamed = await call('/v1/responses', { model: 'x', stream: true, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'ping' }] }] });
  const evs = events(streamed.text);
  assert.equal(evs[0].type, 'response.created');
  assert.equal(evs.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta).join(''), 'PONG');
  assert.equal(evs.at(-1).type, 'response.completed');
  mode = 'tool';
  const tc = JSON.parse((await call('/v1/responses', { model: 'x', tools: [{ type: 'function', name: 'read_file', parameters: { type: 'object' } }], input: 'read a.js' })).text);
  const fc = tc.output.find((o) => o.type === 'function_call');
  assert.deepEqual([fc.name, fc.call_id, JSON.parse(fc.arguments)], ['read_file', 'call_1', { path: 'a.js' }]);
});

test('Gemini front: generateContent, the SSE stream with a functionCall, countTokens, and the x-goog-api-key header', async () => {
  mode = 'text';
  const headers = { authorization: '', 'x-goog-api-key': bridgeSecret() };
  const whole = JSON.parse((await call('/v1beta/models/gemini-x:generateContent', { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }, headers)).text);
  assert.equal(whole.candidates[0].content.parts[0].text, 'PONG');
  assert.equal(whole.usageMetadata.totalTokenCount, 7);
  mode = 'tool';
  const s = await call('/v1beta/models/gemini-x:streamGenerateContent?alt=sse', { contents: [{ role: 'user', parts: [{ text: 'read' }] }],
    tools: [{ functionDeclarations: [{ name: 'read_file', parameters: { type: 'object' } }] }] }, headers);
  const fc = events(s.text).flatMap((e) => e.candidates[0].content.parts).find((p) => p.functionCall);
  assert.deepEqual(fc.functionCall, { name: 'read_file', args: { path: 'a.js' } });
  const count = JSON.parse((await call('/v1beta/models/gemini-x:countTokens', { contents: [{ role: 'user', parts: [{ text: 'hello there' }] }] }, headers)).text);
  assert.ok(count.totalTokens > 0);
  const refused = await call('/v1beta/models/gemini-x:generateContent', { contents: [] }, { authorization: '', 'x-goog-api-key': 'wrong' });
  assert.equal(refused.status, 401);
});

test('an Anthropic provider\'s one-body answer reaches every front that is not streamed, with its usage', async () => {
  const ant = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/m/gw-ant${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bridgeSecret()}` }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const chat = await ant('/v1/chat/completions', { model: 'x', messages: [{ role: 'user', content: 'ping' }] });
  assert.deepEqual([chat.status, chat.body.choices[0].message.content, chat.body.choices[0].finish_reason], [200, 'PÖNG', 'stop']);
  assert.deepEqual(chat.body.usage, { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
  assert.equal((await ant('/v1/responses', { model: 'x', input: 'ping' })).body.output[0].content[0].text, 'PÖNG');
  assert.equal((await ant('/v1beta/models/g:generateContent', { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] })).body.candidates[0].content.parts[0].text, 'PÖNG');
  assert.equal((await ant('/v1/chat/completions', { model: 'x', messages: [{ role: 'user', content: 'garble' }] })).status, 502, 'a body that is no message is an error, not an empty answer');
});

test('each front\'s request becomes the same Anthropic body the core takes', () => {
  const tool = { name: 'read_file', description: 'Read', schema: { type: 'object' } };
  const chat = toAnthropicRequest(chatToNeutral({ messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'hi' },
    { role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"p":1}' } }] }, { role: 'tool', tool_call_id: 'c1', content: 'R' }],
  tools: [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }] }));
  const resp = toAnthropicRequest(responsesToNeutral({ instructions: 'S', input: [{ role: 'user', content: 'hi' },
    { type: 'function_call', call_id: 'c1', name: 'read_file', arguments: '{"p":1}' }, { type: 'function_call_output', call_id: 'c1', output: 'R' }],
  tools: [{ type: 'function', name: 'read_file', description: 'Read', parameters: { type: 'object' } }] }));
  for (const b of [chat, resp]) {
    assert.deepEqual(b.system, [{ type: 'text', text: 'S' }]);
    assert.deepEqual(b.messages, [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'read_file', input: { p: 1 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'R' }] },
    ]);
    assert.deepEqual(b.tools, [{ name: tool.name, description: tool.description, input_schema: tool.schema }]);
  }
  const gem = toAnthropicRequest(geminiToNeutral({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }, { role: 'model', parts: [{ functionCall: { name: 'read_file', args: { p: 1 } }, thoughtSignature: 'sig' }] },
    { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { out: 'R' } } }] }] }, 'g'));
  assert.equal(gem.messages[1].content[0].id, gem.messages[2].content[0].tool_use_id, 'a functionResponse answers the open call of its name');
});

test('a streamed answer: a character split over two network chunks comes out whole (accented letter, CJK, emoji)', () => {
  const text = 'PÖNG 日本語 😀';
  const frame = (ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
  const bytes = Buffer.from(frame({ type: 'message_start', message: { id: 'm', model: 'x', usage: { input_tokens: 1 } } })
    + frame({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    + frame({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
    + frame({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }));
  for (let cut = 1; cut < bytes.length; cut++) {
    const got = [];
    const reader = new AnthropicReader((e) => { if (e.type === 'text') got.push(e.text); });
    reader.push(bytes.subarray(0, cut));
    reader.push(bytes.subarray(cut));
    assert.equal(got.join(''), text, `cut at byte ${cut}`);
  }
});
