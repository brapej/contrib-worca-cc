// test/harness-broker-route.test.mjs — a harness on a gateway model with the credential broker on (the harness contract
// C4, step 9f; harness/broker-route.mjs), and the sandbox's model relay for one (exec-env/relay-route.mjs). Simulated:
// the broker runs in process with the provider's key, the gateway beside it, a stand-in provider, a fake Qwen Code.
//   - the gateway's own key becomes a token minted for the spawn on the model's slot; the broker adds the provider's key;
//     the token is revoked when the spawn ends; a keyless local model needs none.
//   - in a sandbox, Copilot and Codex reach the gateway through the relay: the sandbox gets a dummy key only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addGlobalModel } from '../src/core/settings.mjs';
import { startBridge, stopBridge, bridgeSecret } from '../src/core/bridge/server.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { readBrokerConfig } from '../src/broker/config.mjs';
import { builtinSlots, mergeSlots } from '../src/broker/slots.mjs';
import { startBroker } from '../src/broker/main.mjs';
import { resetBrokerClient, brokerInfo } from '../src/core/broker-client.mjs';
import { brokeredConnection, spawnOfRequest } from '../src/core/harness/broker-route.mjs';
import { gatewayConnect } from '../src/core/engines/gateway-connect.mjs';
import { codexConnect } from '../src/core/engines/codex-connect.mjs';
import { engineModelRoute, CODEX_RELAY_KEY_ENV } from '../src/core/exec-env/relay-route.mjs';
import { runStep } from '../src/core/harness/run-step.mjs';
import { requestFromLegacy } from '../src/core/harness/legacy.mjs';
import { withRequest } from '../src/core/harness/request.mjs';
import { _setGatewayFrontsForTests } from '../src/core/harness/connection.mjs';
import { fakeQwen } from './helpers/fake-gemini-family.mjs';

// The simulated runs treat every harness's gateway front as switched on (the facts keep them off until a live run).
const ALL_FRONTS = Object.freeze({ copilot: ['anthropic-messages'], opencode: ['openai-chat'], goose: ['openai-chat'], qwen: ['openai-chat'], gemini: ['gemini'], codex: ['openai-responses'] });
const POSIX = process.platform === 'win32' ? { skip: 'the fake CLI is a POSIX shell script' } : {};
const OPENAI_KEY = 'sk-openai-broker-held-0001';
const SECRET = 'c'.repeat(48);
let home, worcaHome, fake, broker;
const seen = [];
const prevEnv = {};
for (const k of ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_BROKER_URL', 'WORCA_BROKER_SECRET']) prevEnv[k] = process.env[k];
const GW = Object.freeze({ kind: 'endpoint', via: 'gateway', model: 'oai-gw' });

before(async () => {
  _setGatewayFrontsForTests(ALL_FRONTS);
  home = await mkdtemp(join(tmpdir(), 'worca-br-home-'));
  worcaHome = await mkdtemp(join(tmpdir(), 'worca-br-whome-'));
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_HOME = worcaHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  fake = http.createServer((req, res) => {
    let s = ''; req.on('data', (c) => { s += c; });
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization || '' });
      res.writeHead(req.headers.authorization === `Bearer ${OPENAI_KEY}` ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.headers.authorization === `Bearer ${OPENAI_KEY}`
        ? { id: 'c1', model: 'gpt-x', choices: [{ index: 0, message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 1 } }
        : { error: { message: 'bad key' } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  const slotsFile = join(home, 'slots.json');
  await writeFile(slotsFile, JSON.stringify([{ id: 'openai', upstream: fakeUrl }]));
  const { config, errors } = readBrokerConfig({
    WORCA_BROKER_MODE: 'single', WORCA_BROKER_SECRET: SECRET, WORCA_BROKER_HOST: '127.0.0.1', WORCA_BROKER_PORT: '0',
    WORCA_BROKER_KEY_OPENAI: OPENAI_KEY, WORCA_BROKER_SLOTS_FILE: slotsFile,
  });
  assert.deepEqual(errors, []);
  broker = await startBroker({ config, slots: mergeSlots(builtinSlots(), JSON.parse(readFileSync(slotsFile, 'utf8'))), log: () => {} });
  process.env.WORCA_BROKER_URL = `http://127.0.0.1:${broker.ports.private}`;
  process.env.WORCA_BROKER_SECRET = SECRET;
  resetBrokerClient();
  await brokerInfo({ force: true });
  await addGlobalModel({ id: 'oai-gw', upstream: { provider: 'openai', api: 'openai-chat', model: 'gpt-x', baseUrl: `${fakeUrl}/v1` } });
  await addGlobalModel({ id: 'local-gw', upstream: { provider: 'openai', api: 'openai-chat', model: 'qwen', baseUrl: 'http://127.0.0.1:1/v1' } });
  await startBridge({ log: () => {} });
});

after(async () => {
  _setGatewayFrontsForTests(null);
  await stopBridge();
  await broker?.close();
  await new Promise((r) => fake.close(r));
  resetBrokerClient();
  _resetForTests();
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await Promise.all([home, worcaHome].map((d) => rm(d, { recursive: true, force: true })));
});

const chat = async (baseV1, key) => {
  const r = await fetch(`${baseV1}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'ping' }] }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('the gateway key becomes a spawn token: the broker adds the provider key, and done() revokes the token', async () => {
  const request = withRequest(requestFromLegacy({ engine: 'qwen', prompt: 'p', runId: 'run-1' }), { model: { connection: GW } });
  const connected = await gatewayConnect('qwen', GW);
  const b = await brokeredConnection(request, GW, connected);
  const token = b.connected.probe.env.OPENAI_API_KEY;
  assert.notEqual(token, bridgeSecret(), 'the gateway\'s own key is not handed out');
  assert.ok(!JSON.stringify(b.connected).includes(bridgeSecret()));
  assert.deepEqual(b.connected.secrets, [token], 'the token is the secret the adapter redacts');
  seen.length = 0;
  const ok = await chat(b.connected.probe.env.OPENAI_BASE_URL, token);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.choices[0].message.content, 'PONG');
  assert.equal(seen.at(-1).auth, `Bearer ${OPENAI_KEY}`, 'the broker added the provider\'s key');
  assert.ok(!JSON.stringify(seen).includes(token), 'the token never reaches the provider');
  b.done();
  await new Promise((r) => setTimeout(r, 50));
  const after = await chat(b.connected.probe.env.OPENAI_BASE_URL, token);
  assert.ok([401, 403].includes(after.status), `a revoked token reaches nothing (${after.status})`);
});

test('a keyless local model needs no token; the spawn\'s kind follows its access', async () => {
  const local = { ...GW, model: 'local-gw' };
  const connected = await gatewayConnect('qwen', local);
  const b = await brokeredConnection(withRequest(requestFromLegacy({ engine: 'qwen' }), { model: { connection: local } }), local, connected);
  assert.equal(b.connected, connected);
  assert.equal(spawnOfRequest(requestFromLegacy({ engine: 'qwen', askLockdown: { x: 1 } })).kind, 'ask');
  assert.equal(spawnOfRequest(requestFromLegacy({ engine: 'qwen', spawnKind: 'aux' })).kind, 'aux');
  assert.equal(spawnOfRequest(requestFromLegacy({ engine: 'qwen' })).kind, 'phase');
});

test('runStep with the broker on: the fake CLI is handed a token, never the gateway key, and it is revoked after', POSIX, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'worca-br-fake-'));
  const cwd = await mkdtemp(join(tmpdir(), 'worca-br-cwd-'));
  try {
    const f = fakeQwen(dir, 'ok');
    await runStep(withRequest(requestFromLegacy({ engine: 'qwen', bin: f.bin, cwd, prompt: 'ping', model: 'oai-gw', mock: false, noGit: true }), { model: { connection: GW } }));
    const env = f.env();
    assert.ok(env.OPENAI_API_KEY && env.OPENAI_API_KEY !== bridgeSecret(), 'a spawn token');
    await new Promise((r) => setTimeout(r, 50));
    const st = (await chat(env.OPENAI_BASE_URL, env.OPENAI_API_KEY)).status;
    assert.ok([401, 403].includes(st), `revoked once the spawn ended (${st})`);
  } finally { await Promise.all([dir, cwd].map((d) => rm(d, { recursive: true, force: true }))); }
});

test('in a sandbox: Copilot and Codex reach the gateway through the relay, which signs the call here', async () => {
  const cp = await gatewayConnect('copilot', GW);
  const route = engineModelRoute({ engine: 'copilot', gateway: { baseUrl: cp.env.COPILOT_PROVIDER_BASE_URL, apiKey: cp.env.COPILOT_PROVIDER_API_KEY }, label: 'sandbox' });
  assert.equal(route.upstream, cp.env.COPILOT_PROVIDER_BASE_URL);
  assert.deepEqual(route.allow, [['POST', '/v1/messages']]);
  assert.deepEqual(route.authHeaders(), { 'x-api-key': bridgeSecret() });
  const spawn = route.spawn('http://relay.invalid/r/1');
  assert.equal(spawn.env.COPILOT_PROVIDER_BASE_URL, 'http://relay.invalid/r/1');
  assert.ok(!JSON.stringify(spawn).includes(bridgeSecret()), 'the sandbox never gets the gateway\'s key');

  const cx = await codexConnect(GW);
  const cr = engineModelRoute({ engine: 'codex', endpoint: cx, label: 'sandbox' });
  assert.equal(cr.upstream, cx.baseUrl);
  assert.deepEqual(cr.authHeaders(), { authorization: `Bearer ${bridgeSecret()}` });
  const cs = cr.spawn('http://relay.invalid/r/2');
  assert.equal(cs.env[CODEX_RELAY_KEY_ENV] === bridgeSecret(), false);
  assert.ok(!JSON.stringify(cs).includes(bridgeSecret()));
});
