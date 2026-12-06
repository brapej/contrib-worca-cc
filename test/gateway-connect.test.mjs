// test/gateway-connect.test.mjs — each harness's connect() for a model reached through worca's gateway (the harness
// contract C4, step 9; engines/gateway-connect.mjs). Simulated, no real CLI:
//   1. what each connect() gives is followed the way that CLI builds its call (its documented base URL, path and key
//      header), against the running gateway and a stand-in provider: every one reaches its front and gets the answer.
//   2. a step request carrying the connection runs through runStep on each harness's fake CLI: the CLI is handed the
//      gateway's address, its key and the model, and the gateway's key is in no other harness's env.
// The facts keep every gateway front but Claude Code's switched off (a live run must check one first): connect() is
// built, nothing asks it yet.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addGlobalModel, updateProvider } from '../src/core/settings.mjs';
import { startBridge, stopBridge, bridgeSecret } from '../src/core/bridge/server.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { gatewayConnect, gatewayOn, GATEWAY_FRONT_OF } from '../src/core/engines/gateway-connect.mjs';
import { codexConnect } from '../src/core/engines/codex-connect.mjs';
import { runStep } from '../src/core/harness/run-step.mjs';
import { requestFromLegacy } from './helpers/legacy-request.mjs';
import { withRequest } from '../src/core/harness/request.mjs';
import { _setGatewayFrontsForTests } from '../src/core/harness/connection.mjs';
import { HARNESS_FAKES } from './helpers/harness-fakes.mjs';
import { fakeGatewayQwen } from './helpers/fake-gateway-qwen.mjs';

// The simulated runs treat every harness's gateway front as switched on (the facts keep them off until a live run).
const ALL_FRONTS = Object.freeze({ copilot: ['anthropic-messages'], opencode: ['openai-chat'], goose: ['openai-chat'], qwen: ['openai-chat'], gemini: ['gemini'], codex: ['openai-responses'] });
const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
const scratch = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
let upstream;
const CONNECTION = Object.freeze({ kind: 'endpoint', via: 'gateway', model: 'gw-model' });

before(async () => {
  _setGatewayFrontsForTests(ALL_FRONTS);
  const home = tmp('worca-gwc-home-');
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_HOME = tmp('worca-gwc-whome-');
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  // The stand-in provider: an OpenAI chat endpoint that answers PONG, whole or streamed.
  upstream = http.createServer((req, res) => {
    let s = ''; req.on('data', (c) => { s += c; });
    req.on('end', () => {
      const body = JSON.parse(s || '{}');
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const c of [{ choices: [{ delta: { content: 'PONG' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }]) res.write(`data: ${JSON.stringify(c)}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  await updateProvider('openai', { apiKey: 'sk-provider-key', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1` });
  await addGlobalModel({ id: 'gw-model', upstream: { provider: 'openai', api: 'openai-chat', model: 'up-model' } });
  await startBridge();
});

after(async () => {
  _setGatewayFrontsForTests(null);
  await stopBridge();
  await new Promise((r) => upstream.close(r));
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_HOME', prev.WORCA_HOME], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  _resetForTests();
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

const post = async (url, headers, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, text: await res.text() };
};
const tomlValue = (args, key) => { const a = args.find((x) => x.includes(`.${key}=`)); return a ? JSON.parse(a.slice(a.indexOf('=') + 1)) : null; };

/** Per harness: the call its CLI makes from what connect() gave it, and where the answer's text is. */
const CALLS = {
  copilot: (c) => post(`${c.env.COPILOT_PROVIDER_BASE_URL}/v1/messages`, { 'x-api-key': c.env.COPILOT_PROVIDER_API_KEY, 'anthropic-version': '2023-06-01' },
    { model: c.model, max_tokens: 50, messages: [{ role: 'user', content: 'ping' }] }).then((r) => [r, (b) => b.content[0].text]),
  opencode: (c) => post(`${c.probe.url}/v1/chat/completions`, { authorization: `Bearer ${c.probe.apiKey}` },
    { model: c.model.split('/').slice(1).join('/'), messages: [{ role: 'user', content: 'ping' }] }).then((r) => [r, (b) => b.choices[0].message.content]),
  goose: (c) => post(new URL(c.probe.env.OPENAI_BASE_PATH, `${c.probe.env.OPENAI_HOST}/`).href, { authorization: `Bearer ${c.probe.env.OPENAI_API_KEY}` },
    { model: c.model.split('/')[1], messages: [{ role: 'user', content: 'ping' }] }).then((r) => [r, (b) => b.choices[0].message.content]),
  qwen: (c) => post(`${c.probe.env.OPENAI_BASE_URL}/chat/completions`, { authorization: `Bearer ${c.probe.env.OPENAI_API_KEY}` },
    { model: c.probe.env.OPENAI_MODEL, messages: [{ role: 'user', content: 'ping' }] }).then((r) => [r, (b) => b.choices[0].message.content]),
  gemini: (c) => post(`${c.probe.env.GOOGLE_GEMINI_BASE_URL}/v1beta/models/${c.model}:generateContent`, { 'x-goog-api-key': c.probe.env.GEMINI_API_KEY },
    { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }).then((r) => [r, (b) => b.candidates[0].content.parts[0].text]),
  codex: (c) => post(`${tomlValue(c.args, 'base_url')}/responses`, { authorization: `Bearer ${c.env[tomlValue(c.args, 'env_key')]}` },
    { model: c.model, input: 'ping' }).then((r) => [r, (b) => b.output[0].content[0].text]),
};

for (const harness of Object.keys(CALLS)) {
  test(`${harness}: what connect() gives reaches the gateway's ${GATEWAY_FRONT_OF[harness]} front and the provider's answer`, async () => {
    const c = harness === 'codex' ? await codexConnect(CONNECTION) : await gatewayConnect(harness, CONNECTION);
    assert.deepEqual(c.secrets, [bridgeSecret()], 'the gateway\'s key is the only secret handed out');
    assert.ok(!JSON.stringify(c).includes('sk-provider-key'), 'the provider\'s key stays in worca');
    const [res, textOf] = await CALLS[harness](c);
    assert.equal(res.status, 200, res.text);
    assert.equal(textOf(JSON.parse(res.text)), 'PONG');
  });
}

test('runStep refuses a gateway connection on a harness whose front no live run passed (the facts today)', async () => {
  _setGatewayFrontsForTests(null);
  try {
    await assert.rejects(runStep(withRequest(requestFromLegacy({ engine: 'qwen', prompt: 'p', mock: false }), { model: { connection: CONNECTION } })),
      (err) => err.errorClass === 'config' && /cannot use yet/.test(err.message));
  } finally { _setGatewayFrontsForTests(ALL_FRONTS); }
});

test('a connection not through the gateway gets nothing from gatewayConnect; the facts switch on only the fronts a live run checked', async () => {
  assert.deepEqual(await gatewayConnect('qwen', { kind: 'signin', harness: 'qwen', model: 'qwen3-coder' }), {});
  assert.deepEqual(await gatewayConnect('qwen', { kind: 'endpoint', via: 'direct', model: 'x' }), {});
  // OpenCode: checked 2026-12-04 (its facts' endpoint.gateway). Every other front waits for its own live run.
  assert.deepEqual(Object.keys(GATEWAY_FRONT_OF).filter(gatewayOn), ['opencode'], 'a front is switched on only after a live run checked it');
});

test('a step request with a gateway connection: each fake CLI is handed the gateway, its key and the model', POSIX, async (t) => {
  const keys = Object.keys(process.env).filter((k) => /^(OPENAI_|COPILOT_|GEMINI_|GOOGLE_|QWEN_|GOOSE_|OPENCODE_|CODEX_)/.test(k));
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  t.after(() => Object.assign(process.env, saved));
  const secret = bridgeSecret();
  /** Per harness: what in the fake's record shows the gateway. */
  const SEES = {
    copilot: (r) => [r.env.COPILOT_PROVIDER_BASE_URL, r.env.COPILOT_PROVIDER_API_KEY, r.env.COPILOT_OFFLINE],
    opencode: (r) => { const cfg = JSON.parse(r.env.OPENCODE_CONFIG_CONTENT || '{}'); return [cfg.provider?.worca?.options?.baseURL, cfg.provider?.worca?.options?.apiKey, r.args.includes('worca/gw-model') && cfg.provider?.worca?.name === 'worca' && cfg.provider?.worca?.models?.['gw-model']?.name === 'gw-model']; },
    goose: (r) => [`${r.env.OPENAI_HOST}/${r.env.OPENAI_BASE_PATH}`, r.env.OPENAI_API_KEY, r.args.join(' ').includes('--provider openai --model gw-model')],
    qwen: (r) => [r.env.OPENAI_BASE_URL, r.env.OPENAI_API_KEY, r.args.join(' ').includes('gw-model')],
    gemini: (r) => [r.env.GOOGLE_GEMINI_BASE_URL, r.env.GEMINI_API_KEY, r.args.join(' ').includes('gw-model')],
    codex: (r) => [tomlValue(r.args, 'base_url'), r.env.WORCA_RELAY_KEY, r.args.join(' ').includes('gw-model')],
  };
  for (const harness of Object.keys(SEES)) {
    const dir = tmp(`worca-gwc-${harness}-`);
    const fake = HARNESS_FAKES[harness].make(dir);
    const cwd = tmp('worca-gwc-cwd-');
    const request = withRequest(requestFromLegacy({ engine: harness, bin: fake.bin, cwd, prompt: 'ping', model: 'gw-model', mock: false, noGit: true }),
      { model: { connection: CONNECTION } });
    await runStep(request);
    const rec = HARNESS_FAKES[harness].read(fake);
    assert.ok(rec, `${harness}: the fake CLI ran`);
    const [where, key, model] = SEES[harness](rec);
    assert.match(String(where), /^http:\/\/127\.0\.0\.1:\d+\/m\/gw-model/, `${harness}: pointed at the gateway (${where})`);
    assert.equal(key, secret, `${harness}: the gateway's key`);
    assert.ok(model, `${harness}: the model`);
    assert.ok(!JSON.stringify(rec.env).includes('sk-provider-key'), `${harness}: the provider's key stays in worca`);
  }
});

test('a local spawn on its own gateway tag is metered at the gateway: its result carries what the gateway counted', POSIX, async () => {
  const dir = tmp('worca-gwc-meter-');
  const bin = fakeGatewayQwen(dir, { calls: 2 });
  const events = [];
  const request = withRequest(requestFromLegacy({ engine: 'qwen', bin, cwd: tmp('worca-gwc-mcwd-'), prompt: 'ping', model: 'gw-model', mock: false, noGit: true,
    onEvent: (e) => events.push(e) }), { model: { connection: { ...CONNECTION, tag: 'x:n_meter:1' } } });
  await runStep(request);
  const result = events.find((e) => e.type === 'result');
  assert.ok(result, 'the run ended with a result');
  assert.equal(result.relay?.messages, 2, 'both calls were counted');
  const usage = Object.values(result.relay.byModel)[0];
  assert.deepEqual([usage.input_tokens, usage.output_tokens], [6, 2], 'the provider\'s own counts, summed');
  assert.ok(!events.some((e) => e.type === 'relayCost'), 'nothing was left after the result');
  // A spawn with no tag of its own is not metered: a run's id may be shared.
  const plain = [];
  await runStep(withRequest(requestFromLegacy({ engine: 'qwen', bin, cwd: tmp('worca-gwc-mcwd-'), prompt: 'ping', model: 'gw-model', mock: false, noGit: true,
    onEvent: (e) => plain.push(e) }), { model: { connection: CONNECTION } }));
  assert.equal(plain.find((e) => e.type === 'result')?.relay, undefined);
});

test('two runs of one workflow at the same time share the execution id: each is metered on its own calls only', POSIX, async () => {
  const bins = [fakeGatewayQwen(tmp('worca-gwc-own-a-'), { calls: 3 }), fakeGatewayQwen(tmp('worca-gwc-own-b-'), { calls: 1 })];
  const seen = bins.map(() => []);
  await Promise.all(bins.map((bin, i) => runStep(withRequest(requestFromLegacy({ engine: 'qwen', bin, cwd: tmp('worca-gwc-owncwd-'), prompt: 'ping', model: 'gw-model', mock: false, noGit: true,
    onEvent: (e) => seen[i].push(e) }), { model: { connection: { ...CONNECTION, tag: 'x:n_same:1' } } }))));
  assert.deepEqual(seen.map((ev) => ev.find((e) => e.type === 'result')?.relay?.messages), [3, 1], 'each run booked its own calls');
});
