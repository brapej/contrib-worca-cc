// test/harness-plan-vs-flags.test.mjs — the adapters' capability flags (engines/capabilities.mjs, scaffolding until the
// contract's last step) against their plans (engines/<name>-plan.mjs). A flag says only what a harness lacks next to
// Claude Code; a plan answers per request field and says what the adapter really does. Where they disagree today, the
// disagreement is listed here, so a new one fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listEngines, getEngine } from '../src/core/engines/index.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { checkPlan } from '../src/core/harness/plan.mjs';

/** For each capability: the field whose answer the flag predicts, and a request that sets it. */
const PROBES = {
  resume: ['session.resume', { session: { resume: 'x' } }],
  systemPromptFlag: ['task.instructions', { task: { instructions: 'S' } }],
  effort: ['model.effort', { model: { id: 'gemini-2.5-pro', effort: 'high' } }],
  subagents: ['delegation.agents', { delegation: { agents: { a: { prompt: 'p' } } } }],
  skills: ['context.skills', { context: { skills: ['/s'] } }],
  subagentSystemPrompt: ['delegation.sharedInstructions', { delegation: { sharedInstructions: 'S' } }],
  turnBudget: ['limits.turns', { limits: { turns: 3 } }],
  cost: ['limits.spendUsd', { limits: { spendUsd: 1 } }],
};

/** Today's known disagreements: `<harness>.<capability>` → the plan's answer where the flag would say otherwise. */
const KNOWN = {
  // A flag of true says nothing of how: these harnesses hold no spend cap of their own; worca's limits count their spend.
  'codex.cost': 'worca', 'goose.cost': 'worca', 'opencode.cost': 'worca',
};

test('capability flags and plans agree, but for the known disagreements', () => {
  const found = {};
  for (const e of listEngines().filter((x) => x.name !== 'mock')) {
    for (const [cap, [field, part]] of Object.entries(PROBES)) {
      const request = makeRequest({ harness: e.name, ...part });
      const a = checkPlan(request, getEngine(e.name).plan(request, {})).find((x) => x.field === field);
      const flagSaysHeld = e.capabilities[cap] !== false;
      const planHolds = a.answer === 'held';
      if (flagSaysHeld !== planHolds) found[`${e.name}.${cap}`] = a.answer;
    }
  }
  assert.deepEqual(found, KNOWN);
});
