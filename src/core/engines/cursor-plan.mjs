// src/core/engines/cursor-plan.mjs — how far Cursor holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { unenforcedRules, partialRules, CURSOR_RULE_TERMS } from './cursor.mjs';

/** Cursor's answers for every field `request` sets (harness/plan.mjs). */
export function cursorPlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'cursor', reportsCost: HARNESS_FACTS.cursor.cost,
    notHeld: ['task.instructions', 'model.effort', 'delegation.agents', 'access.subagents', 'context.skills', 'delegation.sharedInstructions', 'limits.turns'],
    ruleAnswers: (rules) => {
      const pr = { deny: rules.map((r) => r.text) };
      return ruleAnswersFrom(rules, { unenforced: unenforcedRules(pr), partial: partialRules(pr) }, { partialHow: CURSOR_RULE_TERMS.reach });
    },
    mcpAnswers: (servers, ctx) => servers.map((s) => (!ctx.remote || typeof s.def?.url === 'string' ? { answer: 'held' }
      : { answer: 'dropped', how: 'a sandbox run keeps url servers only' })),
    over: {
    'access.level': (request) => {
      const level = request.access?.level;
      return level === 'read' || level === 'locked' ? { answer: 'refused', why: 'it has no read-only mode: a read-only job runs on Claude Code instead' } : null;
    },
    'task.attachments': () => ({ answer: 'dropped', how: 'it takes no image attachments' }),
    },
  }, ctx);
}
