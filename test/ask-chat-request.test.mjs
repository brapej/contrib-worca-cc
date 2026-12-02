// test/ask-chat-request.test.mjs — a chat turn's step request (src/core/ask/chat-request.mjs; the harness contract,
// step 5c): one builder for every harness. A relayed chat runs as the agent user; routing env only where the harness
// was checked on Anthropic Messages; the memory line only for a locked-down chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatRequest } from '../src/core/ask/chat-request.mjs';
import { isStepRequest } from '../src/core/harness/request.mjs';

const base = { scratchDir: '/tmp/worca-ask', mcpConfigPath: '/tmp/worca-ask/mcp-1.json', thread: { id: 't1' }, limits: { maxTurns: 5 } };
const resolveModelEnv = (model) => ({ ANTHROPIC_MODEL: `routed-${model}` });

test('the default harness: routing env resolved, no memory line, read access and sub-agents its own', () => {
  const r = chatRequest({ ...base, resolveModelEnv, memoryLine: '\nMEMORY', turn: { prompt: 'hi', systemPrompt: 'SYS', model: 'm1' } });
  assert.ok(isStepRequest(r));
  assert.equal(r.harness, undefined, 'the default harness is named by no option');
  assert.equal(r.model.env.ANTHROPIC_MODEL, 'routed-m1');
  assert.equal(r.task.instructions, 'SYS');
  assert.equal(r.isolation.runAs, undefined, 'not relayed: the server user');
});

test('a locked-down chat (a harness with a chat descriptor): no routing env, the memory line, locked access', () => {
  for (const engine of ['codex', 'qwen']) {
    const r = chatRequest({ ...base, engine, resolveModelEnv, memoryLine: '\nMEMORY', turn: { prompt: 'hi', systemPrompt: 'SYS', model: 'm1' } });
    assert.equal(r.harness, engine);
    assert.equal(r.model.env, undefined, `${engine}: routing env is not its own`);
    assert.equal(r.task.instructions, 'SYS\nMEMORY', `${engine}: its memory named in the instructions`);
    assert.equal(r.access.level, 'locked');
  }
});

test('a relayed chat runs as the person\'s agent user on every harness', () => {
  for (const engine of [undefined, 'codex', 'copilot']) {
    const r = chatRequest({ ...base, engine, relayed: true, turn: { prompt: 'hi', model: 'm1' } });
    assert.equal(r.isolation.runAs, 'agent', `${engine || 'default'}: relayed`);
  }
});
