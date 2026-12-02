// test/harness-connection.test.mjs — how a model reaches a harness (harness/connection.mjs, the contract's C4): the
// connection of a catalog entry, whether a harness can take it, what each adapter's connect() turns it into, and the
// broker's answer per connection. Simulated: the catalog sits in a temp home, nothing is spawned.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withEnv } from './helpers/with-env.mjs';
import { addGlobalModel, updateProvider } from '../src/core/settings.mjs';
import { connectionFor, connectionRefusal, connect } from '../src/core/harness/connection.mjs';
import { getEngine } from '../src/core/engines/index.mjs';
import { brokerConnectionRefusal } from '../src/core/broker-client.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { stopBridge } from '../src/core/bridge/server.mjs';

useTempHome(after);
after(() => stopBridge());

/** A catalog of its own: the global model list lives under the OS home. */
const withHome = (fn) => { const h = mkdtempSync(join(tmpdir(), 'worca-conn-home-')); return withEnv({ HOME: h, USERPROFILE: h, WORCA_TEST_ALLOW_HOME_FALLBACK: '1' }, fn); };

test('a plain id is the harness\'s own sign-in; a catalog entry routes it through the gateway, directly or by its env', () => withHome(async () => {
  assert.deepEqual(connectionFor('opus', 'claude'), { kind: 'signin', harness: 'claude', model: 'opus' });
  assert.deepEqual(connectionFor(null, 'codex'), { kind: 'signin', harness: 'codex', model: null });
  await updateProvider('openai', { apiKey: 'sk-test', baseUrl: 'http://127.0.0.1:9/v1' });
  await addGlobalModel({ id: 'gw-gpt', upstream: { provider: 'openai', api: 'openai-chat', model: 'gpt-x' } });
  await addGlobalModel({ id: 'resp-gpt', engine: 'codex', upstream: { provider: 'openai', api: 'openai-responses', model: 'gpt-y' } });
  await addGlobalModel({ id: 'routed', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 't' } });
  assert.deepEqual(connectionFor('gw-gpt', 'claude'), { kind: 'endpoint', via: 'gateway', model: 'gw-gpt', provider: 'openai', api: 'openai-chat' });
  assert.deepEqual(connectionFor('resp-gpt', 'codex'), { kind: 'endpoint', via: 'direct', model: 'resp-gpt', provider: 'openai', api: 'openai-responses' });
  assert.equal(connectionFor('resp-gpt', 'claude').via, 'gateway', 'Claude Code reaches it through the gateway');
  assert.deepEqual(connectionFor('routed', 'claude'), { kind: 'endpoint', via: 'routing', model: 'routed' });

  // Who can take what (facts endpoint.verified): Claude Code the gateway and routing, Codex its own endpoint.
  assert.equal(connectionRefusal(connectionFor('gw-gpt', 'claude'), 'claude'), null);
  assert.match(connectionRefusal(connectionFor('gw-gpt', 'copilot'), 'copilot'), /model bridge, which copilot cannot use yet/);
  assert.match(connectionRefusal(connectionFor('routed', 'codex'), 'codex'), /routed to a custom endpoint for Claude Code and cannot run on codex/);
  assert.equal(connectionRefusal(connectionFor('resp-gpt', 'codex'), 'codex'), null);

  // connect(): Claude Code gets the gateway's address in its env; Codex its own provider overrides and the key.
  const c = await connect(connectionFor('gw-gpt', 'claude'), 'claude', { adapterOf: getEngine });
  assert.match(c.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+/);
  const x = await connect(connectionFor('resp-gpt', 'codex'), 'codex', { adapterOf: getEngine });
  assert.ok(x.args.includes('model_provider="worca_resp-gpt"'));
  assert.deepEqual(x.secrets, ['sk-test']);
  assert.deepEqual(await connect(connectionFor('opus', 'claude'), 'claude', { adapterOf: getEngine }), {});
  assert.deepEqual(await connect({ kind: 'signin', harness: 'goose' }, 'goose', { adapterOf: getEngine }), {}, 'no connect(): nothing');
}));

test('the broker refuses a harness\'s own sign-in; a gateway connection only where the gateway reaches the harness', () => {
  const env = { WORCA_BROKER_URL: 'http://broker.invalid', WORCA_BROKER_SECRET: 's' };
  assert.match(brokerConnectionRefusal({ kind: 'signin', harness: 'codex' }, 'codex', env), /signs in with its own credentials/);
  assert.equal(brokerConnectionRefusal({ kind: 'signin', harness: 'claude' }, 'claude', env), null);
  const gw = { kind: 'endpoint', via: 'gateway', model: 'm' };
  assert.match(brokerConnectionRefusal(gw, 'copilot', env), /broker/, 'not yet reached: refused as today');
  assert.equal(brokerConnectionRefusal(gw, 'copilot', env, { gatewayReaches: () => true }), null);
});

test('a request carries the connection; a set field the request knows', () => {
  const r = makeRequest({ harness: 'claude', model: { id: 'm', connection: { kind: 'signin', harness: 'claude', model: 'm' } } });
  assert.equal(r.model.connection.kind, 'signin');
});
