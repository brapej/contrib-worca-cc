// test/harness-endpoint-probe.test.mjs — tools/harness-endpoint-probe.mjs, the one-call check before a harness's gateway
// front is switched on (the harness contract, step 9). Simulated: a stand-in Qwen Code that does what the real one does
// with the env worca hands it (calls $OPENAI_BASE_URL/chat/completions with $OPENAI_API_KEY) and prints the answer as a
// stream-json run, against the running gateway and a stand-in provider. Nothing is paid; no real CLI runs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addGlobalModel, updateProvider } from '../src/core/settings.mjs';
import { stopBridge } from '../src/core/bridge/server.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { shHelpPrelude } from './helpers/fake-cli-help.mjs';
import { qwenReplyLines } from './helpers/fake-gemini-family.mjs';
import { QWEN_CLI_FLAGS, QWEN_CHAT_ONLY_FLAGS, QWEN_MIN_VERSION } from '../src/core/engines/cli-specs.mjs';
import { probeEndpoint } from '../tools/harness-endpoint-probe.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLI is a POSIX shell script' } : {};
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
const scratch = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
let upstream;
let calls = 0;

before(async () => {
  const home = tmp('worca-probe-home-');
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_HOME = tmp('worca-probe-whome-');
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  upstream = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  await updateProvider('openai', { apiKey: 'sk-probe', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1` });
  await addGlobalModel({ id: 'probe-model', upstream: { provider: 'openai', api: 'openai-chat', model: 'up-model' } });
});

after(async () => {
  await stopBridge();
  await new Promise((r) => upstream.close(r));
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_HOME', prev.WORCA_HOME], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  _resetForTests();
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

/** A stand-in qwen: `call` — it calls the endpoint its env names and prints the answer; otherwise it prints `reply`. */
function fakeQwenCli({ call, reply = 'PONG' }) {
  const dir = tmp('worca-probe-fake-');
  const js = join(dir, 'qwen.cjs');
  const lines = (text) => qwenReplyLines(text).map((l) => JSON.stringify(l)).join('\n');
  writeFileSync(js, call
    ? `(async()=>{const r=await fetch(process.env.OPENAI_BASE_URL+"/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+process.env.OPENAI_API_KEY},` +
      `body:JSON.stringify({model:process.env.OPENAI_MODEL,messages:[{role:"user",content:"x"}]})});const b=await r.json();const t=(b.choices&&b.choices[0].message.content)||"";` +
      `const L=${JSON.stringify(qwenReplyLines('@@'))}.map((l)=>JSON.stringify(l).split("@@").join(t));process.stdout.write(L.join("\\n")+"\\n");})();`
    : `process.stdout.write(${JSON.stringify(lines(reply) + '\n')});`);
  const bin = join(dir, 'qwen');
  writeFileSync(bin, `#!/bin/sh\n${shHelpPrelude(dir, { name: 'qwen', version: QWEN_MIN_VERSION, flags: [...QWEN_CLI_FLAGS, ...QWEN_CHAT_ONLY_FLAGS] })}cat > /dev/null\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

test('without --yes the probe runs nothing and says what one run would spend', async () => {
  const r = await probeEndpoint({ harness: 'qwen', model: 'probe-model' });
  assert.equal(r.ran, false);
  assert.match(r.plan, /one paid call to openai/);
  assert.equal(r.front, 'openai-chat');
  assert.equal(calls, 0);
});

test('the probe refuses a model the gateway does not serve and a harness with no front', async () => {
  await assert.rejects(probeEndpoint({ harness: 'qwen', model: 'no-such-model', yes: true }), /not a catalog model worca's gateway serves/);
  await assert.rejects(probeEndpoint({ harness: 'cursor', model: 'probe-model' }), /no gateway front/);
});

test('a CLI that reaches the gateway: the provider answers, the word comes back, and the facts line to add', POSIX, async () => {
  const before = calls;
  const r = await probeEndpoint({ harness: 'qwen', model: 'probe-model', bin: fakeQwenCli({ call: true }), yes: true });
  assert.equal(r.verdict, 'reached', JSON.stringify(r));
  assert.equal(calls, before + 1, 'one call reached the provider');
  assert.match(r.factsLine, /facts\/qwen\.mjs: endpoint\.gateway gets 'openai-chat'/);
});

test('a CLI that never calls the gateway fails the probe, whatever it prints', POSIX, async () => {
  const r = await probeEndpoint({ harness: 'qwen', model: 'probe-model', bin: fakeQwenCli({ call: false }), yes: true });
  assert.equal(r.reached, false);
  assert.equal(r.verdict, 'the CLI never called the gateway');
  assert.equal(r.factsLine, undefined);
});
