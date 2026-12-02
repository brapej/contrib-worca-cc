// src/core/engines/codex-plan.mjs — how far Codex holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { describeUnattachableMcp } from './capabilities.mjs';
import { codexCapabilities, unenforcedRules, partialRules, codexMcpProblems, CODEX_COMMAND_RULE_REACH } from './codex.mjs';

/** Codex's answers for every field `request` sets (harness/plan.mjs). */
export function codexPlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'codex', capabilities: codexCapabilities, reportsCost: HARNESS_FACTS.codex.cost,
    ruleAnswers: (rules) => {
      const pr = { deny: rules.map((r) => r.text) };
      return ruleAnswersFrom(rules, { unenforced: unenforcedRules(pr), partial: partialRules(pr) }, { partialHow: CODEX_COMMAND_RULE_REACH });
    },
    mcpAnswers: (servers, ctx) => {
      if (ctx.remote) return servers.map(() => ({ answer: 'dropped', how: 'a sandbox run attaches no MCP server' }));
      const problems = codexMcpProblems(Object.fromEntries(servers.map((s) => [s.name, s.def])));
      return mcpAnswersFrom(servers, problems, (reason) => describeUnattachableMcp('codex', [{ name: '', reason }]).replace(/: $/, ''));
    },
    over: {
    },
  }, ctx);
}
