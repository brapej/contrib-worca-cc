// src/core/engines/gemini-plan.mjs — how far Gemini CLI holds a step request (the harness contract, C3:
// src/core/harness/plan.mjs). Built on what the adapter already knows: its capabilities, the deny rules it holds in
// full, in part or not at all, and the MCP servers it cannot attach.

import { adapterPlan, ruleAnswersFrom, mcpAnswersFrom } from '../harness/plan.mjs';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { unenforcedRules, partialRules, GEMINI_RULE_TERMS } from './gemini.mjs';

/** Gemini CLI's answers for every field `request` sets (harness/plan.mjs). `ctx.driver: 'acp'` (engines/acp/driver.mjs):
 *  worca answers each action Gemini asks about from the neutral rules (harness/permission.mjs), so the command, path,
 *  web and MCP rules are worca's, a rule worca cannot read is dropped, and read access holds (every write and command
 *  is denied). */
export function geminiPlan(request, ctx = {}) {
  if (ctx.driver === 'acp') {
    return adapterPlan(request, {
      name: 'gemini', reportsCost: HARNESS_FACTS.gemini.cost,
      notHeld: ['task.instructions', 'delegation.agents', 'access.subagents', 'context.skills', 'delegation.sharedInstructions', 'limits.turns'],
      ruleAnswers: (rules) => rules.map((r) => (r.deny === 'other'
        ? { answer: 'dropped', how: `worca cannot read ${r.text}` }
        : { answer: 'worca', how: `worca answers when Gemini CLI asks (${r.text})` })),
      over: {
        'access.level': (req) => (req.access?.level === 'read' ? { answer: 'worca', how: 'worca denies every write and command Gemini CLI asks about' } : null),
        'task.attachments': () => ({ answer: 'dropped', how: 'it takes no image attachments' }),
      },
    }, ctx);
  }
  return adapterPlan(request, {
    name: 'gemini', reportsCost: HARNESS_FACTS.gemini.cost,
    notHeld: ['task.instructions', 'delegation.agents', 'access.subagents', 'context.skills', 'delegation.sharedInstructions', 'limits.turns'],
    ruleAnswers: (rules) => {
      const pr = { deny: rules.map((r) => r.text) };
      return ruleAnswersFrom(rules, { unenforced: unenforcedRules(pr), partial: partialRules(pr) }, { partialHow: GEMINI_RULE_TERMS.reach });
    },
    over: {
    'access.level': (request) => {
      const level = request.access?.level;
      return level === 'read' ? { answer: 'refused', why: 'it has no verified read-only mode unless locked down for a chat: a read-only job runs on Claude Code instead' } : null;
    },
    'task.attachments': () => ({ answer: 'dropped', how: 'it takes no image attachments' }),
    // Gemini CLI's thinking setting exists for the 2.5 and 3 families only (gemini.mjs GEMINI_THINKING).
    'model.effort': (request) => (/gemini-(2\.5|3)/i.test(String(request.model?.id || '')) ? null
      : { answer: 'partly', how: 'it applies to the Gemini 2.5 and 3 models only' }),
    },
  }, ctx);
}
