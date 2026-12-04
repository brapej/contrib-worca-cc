// test/session-cold-redispatch.test.mjs — F20: a step re-dispatched cold after its conversation was lost
// (orchestrator.mjs _reattachFor → ctx.coldRedispatch) reaches the session host on the step request, which records its
// dispatch as cold. Before the harness contract no builder carried it, so the host never saw it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { useTempHome } from './helpers/temp-home.mjs';
import { createSessionHosts } from '../src/core/session-host.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { spec, decisions, fakePort, member, okFrames, framesTransport, SID } from './helpers/session-host-fakes.mjs';
import { agentTypeFor } from '../src/core/engines/session-dispatch.mjs';

useTempHome(after);

const request = (cold) => makeRequest({ task: { instructions: 'SYS', prompt: 'TASK' }, workspace: { cwd: tmpdir() }, access: { level: 'write' },
  extras: { claude: { toolLists: { allowed: ['Read'] } } }, test: { mock: true }, control: { signal: new AbortController().signal },
  observe: { onEvent: () => {} }, ...(cold ? { session: { cold: true } } : {}) });

for (const cold of [false, true]) {
  test(`a ${cold ? 'cold re-dispatch' : 'first dispatch'} reaches the host as ${cold ? 'cold' : 'warm'}`, async () => {
    const port = fakePort({ mock: false });
    const { transport } = framesTransport((h) => okFrames({ agentType: agentTypeFor('x:n_a:1', 1) }));
    const host = createSessionHosts({ specs: [spec(['n_a', 'n_b'])], decisions: decisions('subagents'), port, transport }).hosts.get(SID);
    await host.run(request(cold), member('n_a')).catch(() => {});
    const dispatch = port.records.find((r) => r.kind === 'dispatch');
    assert.ok(dispatch, 'the host dispatched');
    assert.equal(dispatch.cold, cold);
  });
}

test('a pipeline step\'s request carries the cold marker the orchestrator set on its context', async () => {
  const { stepRequest } = await import('../src/core/phases.mjs');
  const ctx = { projectDir: tmpdir(), harnessOpts: { mock: true }, node: { id: 'n_a', key: 'implementer', tools: [] } };
  assert.equal(stepRequest({ ...ctx, coldRedispatch: true }, { role: 'implementer', prompt: 'P', systemPrompt: 'S' }).session?.cold, true);
  assert.equal(stepRequest(ctx, { role: 'implementer', prompt: 'P', systemPrompt: 'S' }).session?.cold, undefined);
});
