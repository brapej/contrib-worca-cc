// src/core/engines/claude-plan.mjs — how far Claude Code holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { claudeCapabilities } from './claude.mjs';

/** Claude Code's answers for every field `request` sets (harness/plan.mjs). */
export function claudePlan(request, ctx = {}) {
  return adapterPlan(request, {
    name: 'claude', claudeFlags: true, capabilities: claudeCapabilities, reportsCost: HARNESS_FACTS.claude.cost,
    over: {
    },
  }, ctx);
}
