// src/core/engines/copilot-plan.mjs — how far GitHub Copilot holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { describeUnattachableMcp } from './capabilities.mjs';
import { copilotCapabilities, unenforcedRules, partialRules, copilotMcpProblems, COPILOT_COMMAND_RULE_REACH } from './copilot.mjs';

/** GitHub Copilot's answers for every field `request` sets (harness/plan.mjs). */
export function copilotPlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'copilot', capabilities: copilotCapabilities, reportsCost: HARNESS_FACTS.copilot.cost,
    ruleAnswers: (rules) => {
      const pr = { deny: rules.map((r) => r.text) };
      return ruleAnswersFrom(rules, { unenforced: unenforcedRules(pr), partial: partialRules(pr) }, { partialHow: COPILOT_COMMAND_RULE_REACH });
    },
    mcpAnswers: (servers, ctx) => {
      if (ctx.remote) return servers.map((s) => (typeof s.def?.url === 'string' ? { answer: 'held' } : { answer: 'dropped', how: 'a sandbox run keeps url servers only' }));
      const problems = copilotMcpProblems(Object.fromEntries(servers.map((s) => [s.name, s.def])));
      return mcpAnswersFrom(servers, problems, (reason) => describeUnattachableMcp('copilot', [{ name: '', reason }]).replace(/: $/, ''));
    },
    over: {
    'task.attachments': () => ({ answer: 'dropped', how: 'it takes no image attachments' }),
    },
  }, ctx);
}
