// test/harness-connections.test.mjs — which harness runs which connection, from the harness facts (the harness
// contract C4, step 7a): the same answer the old hand-written rule gave for every kind of catalog entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harnessesOf, connectionOf, codexReaches, directReach, GATEWAY_FRONTS } from '../src/shared/connections.mjs';

/** The harnesses whose gateway front a live run switched on since (their facts' endpoint.gateway), after Claude Code. */
const GATEWAY_ON = ['opencode'];

/** The rule before the facts (connections.mjs, until step 7a), with those harnesses on every key or endpoint provider. */
function oldHarnessesOf(m) {
  const c = connectionOf(m);
  if (c.kind === 'signin') return [c.engine];
  if (c.kind === 'env') return ['claude'];
  const via = ['claude', ...GATEWAY_ON];
  if (!c.codex) return via;
  return c.prefer === 'codex' ? ['codex', ...via] : [...via, 'codex'];
}

const ENTRIES = [
  { id: 'opus' }, { id: 'gpt-5.5', engine: 'codex' }, { id: 'c', engine: 'cursor' }, { id: 'g', engine: 'gemini' }, { id: 'x', engine: 'copilot' },
  { id: 'r', env: { ANTHROPIC_BASE_URL: 'http://x' } }, { id: 'routed', routed: true },
  { id: 'or', upstream: { provider: 'openai', api: 'openai-chat' } },
  { id: 'resp', upstream: { provider: 'openai', api: 'openai-responses' } },
  { id: 'resp-codex', engine: 'codex', upstream: { provider: 'openai', api: 'openai-responses' } },
  { id: 'resp-or', upstream: { provider: 'openai', api: 'openai-responses', openrouter: true } },
  { id: 'cp', upstream: { provider: 'copilot' } }, { id: 'ant', upstream: { provider: 'anthropic', api: 'anthropic-messages' } },
  { id: 'gem', upstream: { provider: 'google', api: 'openai-chat' } }, { id: 'b', bridged: 'openai', upstreamApi: 'openai-responses' },
];

test('every kind of entry runs on the same harnesses as before, plus those switched on at the gateway, in the same order', () => {
  for (const m of ENTRIES) assert.deepEqual(harnessesOf(m), oldHarnessesOf(m), m.id);
});

test('the gateway serves four fronts; Codex reaches an OpenAI Responses endpoint itself', () => {
  assert.deepEqual([...GATEWAY_FRONTS], ['anthropic-messages', 'openai-chat', 'openai-responses', 'gemini']);
  assert.deepEqual(directReach({ provider: 'openai', api: 'openai-responses' }), ['codex']);
  assert.deepEqual(directReach({ provider: 'openai', api: 'openai-chat' }), []);
  assert.equal(codexReaches({ provider: 'openai', api: 'openai-responses', openrouter: true }), false);
});
