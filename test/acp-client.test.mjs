// test/acp-client.test.mjs — the ACP JSON-RPC client (src/core/engines/acp/client.mjs) and the long-lived spawn it runs
// over (engines/spawn.mjs superviseSession), against a fake ACP agent. The harness contract, step 11a.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAcpClient, initializeAcp, AcpError, ACP_PROTOCOL_VERSION } from '../src/core/engines/acp/client.mjs';
import { superviseSession } from '../src/core/engines/spawn.mjs';
import { fakeAcpAgent } from './helpers/fake-acp-agent.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake agent is a POSIX shell script' } : {};
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'worca-acp-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A client wired to an in-memory peer: `sent` holds what the client wrote. */
function paired(o = {}) {
  const sent = [];
  const client = createAcpClient({ send: (l) => sent.push(JSON.parse(l)), ...o });
  return { client, sent };
}

test('a request resolves with its result and rejects with the agent\'s error; stray lines are not JSON-RPC', async () => {
  const { client, sent } = paired();
  const ok = client.request('session/new', { cwd: '/w' });
  assert.deepEqual(sent[0], { jsonrpc: '2.0', id: 1, method: 'session/new', params: { cwd: '/w' } });
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { sessionId: 's1' } }));
  assert.deepEqual(await ok, { sessionId: 's1' });
  const bad = client.request('session/load', {});
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -32002, message: 'session not found' } }));
  await assert.rejects(bad, (e) => e instanceof AcpError && e.code === -32002 && /session\/load: session not found/.test(e.message));
  assert.equal(client.receive('Loaded cached credentials.'), false);
});

test('notifications reach their listener; an agent request is answered with the handler\'s result or an error', async () => {
  const seen = [];
  const { client, sent } = paired({
    onNotification: (m, p) => seen.push([m, p]),
    onRequest: async (m, p) => (m === 'session/request_permission' ? { outcome: { outcome: 'selected', optionId: p.options[0].optionId } } : undefined),
  });
  client.receive(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk' } } }));
  assert.equal(seen[0][0], 'session/update');
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'session/request_permission', params: { options: [{ optionId: 'allow' }] } }));
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'fs/read_text_file', params: {} }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.find((m) => m.id === 7), { jsonrpc: '2.0', id: 7, result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
  assert.equal(sent.find((m) => m.id === 8).error.code, -32601, 'a method worca does not offer');
});

test('close rejects every open request; a closed client sends nothing more', async () => {
  const { client, sent } = paired();
  const a = client.request('session/prompt', {});
  client.close(new Error('gone'));
  await assert.rejects(a, /gone/);
  await assert.rejects(client.request('initialize', {}), /gone/);
  assert.equal(sent.length, 1);
});

test('superviseSession: initialize over a real child, then end() makes its exit the end of the session', POSIX, async () => {
  const fake = fakeAcpAgent(tmp(), {});
  let client;
  const s = superviseSession({ file: fake.bin, args: ['--acp'], displayBin: 'gemini', cwd: tmp(), env: process.env, cleanup: () => {},
    onEvent: () => {}, onStdoutLine: (l) => { client.receive(l); }, stdoutErrorDetail: () => '', classify: () => null,
    spawnError: (e) => e, onDone: (code) => ({ code }) });
  client = createAcpClient({ send: s.write });
  const init = await initializeAcp(client);
  assert.equal(init.protocolVersion, ACP_PROTOCOL_VERSION);
  s.end();
  assert.deepEqual(await s.done, { code: 0 });
  assert.equal(fake.records()[1].method, 'initialize');
  assert.equal(s.write('{}'), false, 'nothing is written after end()');
});

test('initializeAcp refuses an agent on another protocol version; a sandbox gets no session', POSIX, async () => {
  const fake = fakeAcpAgent(tmp(), { protocolVersion: 2 });
  let client;
  const s = superviseSession({ file: fake.bin, args: ['--acp'], displayBin: 'gemini', cwd: tmp(), env: process.env, cleanup: () => {},
    onEvent: () => {}, onStdoutLine: (l) => { client.receive(l); }, stdoutErrorDetail: () => '', classify: () => null,
    spawnError: (e) => e, onDone: (code) => ({ code }) });
  client = createAcpClient({ send: s.write });
  await assert.rejects(initializeAcp(client), (e) => e.errorClass === 'config' && /version 2/.test(e.message));
  s.end();
  await s.done;
  assert.throws(() => superviseSession({ execEnv: { remote: true, label: 'an E2B sandbox' }, displayBin: 'gemini' }), /cannot run in an E2B sandbox/);
});
