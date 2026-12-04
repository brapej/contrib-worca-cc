// src/core/engines/goose-plan.mjs — how far Goose holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, mcpAnswersFrom, NO_RULE } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { describeUnattachableMcp } from './mcp-attach.mjs';
import { gooseMcpProblems } from './goose.mjs';

/** Goose's answers for every field `request` sets (harness/plan.mjs). */
export function goosePlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'goose', reportsCost: HARNESS_FACTS.goose.cost,
    notHeld: ['delegation.agents', 'access.subagents', 'context.skills', 'delegation.sharedInstructions', 'limits.turns'],
    ruleAnswers: (rules) => rules.map(() => NO_RULE),
    mcpAnswers: (servers, ctx) => {
      const problems = gooseMcpProblems(Object.fromEntries(servers.map((s) => [s.name, s.def])));
      return mcpAnswersFrom(servers, problems, (reason) => describeUnattachableMcp('goose', [{ name: '', reason }]).replace(/: $/, ''));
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
