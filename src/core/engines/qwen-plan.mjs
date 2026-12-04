// src/core/engines/qwen-plan.mjs — how far Qwen Code holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { unenforcedRules, partialRules, QWEN_RULE_TERMS } from './qwen.mjs';

/** Qwen Code's answers for every field `request` sets (harness/plan.mjs). */
export function qwenPlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'qwen', reportsCost: HARNESS_FACTS.qwen.cost,
    notHeld: ['delegation.agents', 'access.subagents', 'context.skills', 'delegation.sharedInstructions', 'limits.turns'],
    ruleAnswers: (rules) => {
      const pr = { deny: rules.map((r) => r.text) };
      return ruleAnswersFrom(rules, { unenforced: unenforcedRules(pr), partial: partialRules(pr) }, { partialHow: QWEN_RULE_TERMS.reach });
    },
    over: {
    'access.level': (request) => {
      const level = request.access?.level;
      return level === 'read' ? { answer: 'refused', why: 'it has no verified read-only mode unless locked down for a chat: a read-only job runs on Claude Code instead' } : null;
    },
    'task.attachments': () => ({ answer: 'dropped', how: 'it takes no image attachments' }),
    },
  }, ctx);
}
