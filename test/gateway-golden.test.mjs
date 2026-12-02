// test/gateway-golden.test.mjs — the gateway core's exact bytes (the harness contract, step 8a): for each case, every
// call the core makes upstream (url, body) and everything it writes back (status, the joined writes), from
// upstream.mjs handleMessages with an injected fetch. A rewrite of the upstream writers (translate/) must keep these.
// The generated message and tool ids are normalised (random per call). Regenerate after a DELIBERATE change, review
// the diff: UPDATE_GATEWAY_GOLDEN=1 node --test test/gateway-golden.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addGlobalModel, updateProvider } from '../src/core/settings.mjs';
import { findBridgedEntry } from '../src/core/bridge/registry.mjs';
import { handleMessages, _resetBridgeWarnings } from '../src/core/bridge/upstream.mjs';
import { _resetBridgeTelemetry } from '../src/core/bridge/telemetry.mjs';
import { _resetForTests } from '../src/core/db.mjs';

const DIR = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'gateway-golden');
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };

before(async () => {
  const home = await mkdtemp(join(tmpdir(), 'worca-golden-home-'));
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_HOME = await mkdtemp(join(tmpdir(), 'worca-golden-whome-'));
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  await updateProvider('openai', { apiKey: 'sk-golden', baseUrl: 'http://upstream.invalid/v1' });
  await addGlobalModel({ id: 'g-chat', upstream: { provider: 'openai', api: 'openai-chat', model: 'up-chat' } });
  await addGlobalModel({ id: 'g-resp', upstream: { provider: 'openai', api: 'openai-responses', model: 'up-resp' } });
});
after(() => {
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_HOME', prev.WORCA_HOME], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  _resetForTests();
});

const sseBody = (chunks) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
const respond = (status, body, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

/** The cases: a catalog entry, the Anthropic request the CLI sends, and what the upstream answers. */
const CASES = {
  'chat-buffered': { id: 'g-chat', body: { model: 'g-chat', max_tokens: 100, system: [{ type: 'text', text: 'S' }], messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }] },
    answer: () => respond(200, { choices: [{ message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } }) },
  'chat-stream-tool': { id: 'g-chat', body: { model: 'g-chat', max_tokens: 100, stream: true, messages: [{ role: 'user', content: 'read' }],
    tools: [{ name: 'Read', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }] },
  answer: () => respond(200, sseBody([
    { choices: [{ delta: { role: 'assistant', content: 'Reading.' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'Read', arguments: '{"path":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a.js"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 9, completion_tokens: 4 } },
  ]), 'text/event-stream') },
  'chat-failed': { id: 'g-chat', body: { model: 'g-chat', max_tokens: 100, messages: [{ role: 'user', content: 'x' }] },
    answer: () => respond(400, { error: { message: 'maximum context length exceeded' } }) },
  'responses-buffered': { id: 'g-resp', body: { model: 'g-resp', max_tokens: 100, messages: [{ role: 'user', content: 'ping' }] },
    answer: () => respond(200, { id: 'resp_1', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'PONG' }] }], usage: { input_tokens: 4, output_tokens: 1 } }) },
};

/** Normalise what differs per call: generated ids. */
const norm = (s) => String(s).replace(/msg_bridge_[A-Za-z0-9]+/g, 'msg_bridge_<ID>').replace(/toolu_bridge_[A-Za-z0-9]+/g, 'toolu_bridge_<ID>');

for (const [name, c] of Object.entries(CASES)) {
  test(`gateway core: ${name}`, async () => {
    _resetBridgeWarnings(); _resetBridgeTelemetry();
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return c.answer(); };
    const out = { status: null, writes: [], json: null };
    const reply = { status: (code) => { out.status = code; }, write: (chunk) => { out.writes.push(String(chunk)); }, end: () => {},
      json: (code, obj) => { out.status = code; out.json = obj; } };
    await handleMessages({ entry: findBridgedEntry(c.id), body: structuredClone(c.body), fetch }, reply);
    const actual = { calls, status: out.status, json: out.json, written: out.writes.join('') };
    const text = norm(`${JSON.stringify(actual, null, 2)}\n`);
    const file = join(DIR, `${name}.json`);
    if (process.env.UPDATE_GATEWAY_GOLDEN === '1') { mkdirSync(DIR, { recursive: true }); writeFileSync(file, text); return; }
    assert.ok(existsSync(file), `${file}: no golden yet (UPDATE_GATEWAY_GOLDEN=1)`);
    assert.equal(text, readFileSync(file, 'utf8'), `${name}: the gateway core's bytes changed`);
  });
}
