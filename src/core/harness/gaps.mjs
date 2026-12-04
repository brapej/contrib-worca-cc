// src/core/harness/gaps.mjs — what a harness lacks next to Claude Code, and what worca does instead: the run-start
// gate's "no <gap>" lines (run-harness.mjs _engineGateOn), one per gap, in this order. Each gap is read from what the
// harness states: a fact in its facts file (src/shared/harness/facts) or its plan's answer on one request field
// (engines/<name>-plan.mjs through harness/plan.mjs), asked of a request that sets only that field.
import { factsOf } from '../../shared/harness/index.mjs';
import { planFor } from './plan.mjs';

/** A gap read from a fact: the harness lacks it when the fact is `false` (rules: when it holds none). */
const fact = (name) => ({ lacks: (f) => (name === 'rules' ? f?.rules === 'none' : f?.[name] === false) });
/** A gap read from the plan: the harness lacks it when its answer on `field` for `partial` is `answer`. */
const plan = (field, partial, answer) => ({ field, partial, answer });

/** The gaps in their run-log order, each with what worca does instead. */
const GAPS = Object.freeze([
  ['resume', plan('session.resume', { session: { resume: 'probe' } }, 'dropped'), 'interrupted nodes re-run fresh; stored session ids are ignored'],
  ['systemPromptFlag', plan('task.instructions', { task: { instructions: 'probe' } }, 'worca'), 'the system prompt is folded into the user prompt behind a delimiter'],
  ['allowedTools', fact('allowedTools'), 'the per-role tool restriction is dropped; the engine runs its own tool set'],
  ['effort', plan('model.effort', { model: { effort: 'high' } }, 'dropped'), 'the per-role effort hint is dropped'],
  ['cost', fact('cost'), 'cost cells stay blank and totals stay 0 (cost unknown, not free)'],
  ['subagents', fact('subagents'), 'no sub-agent tool is granted; research fan-out runs serially'],
  ['hookTelemetry', fact('hookTelemetry'), 'no per-sub-agent hook telemetry'],
  ['streamEvents', fact('streamEvents'), 'no incremental output; progress shows when the node ends'],
  ['skills', plan('context.skills', { context: { skills: ['/probe'] } }, 'dropped'), 'no Skill tool over .claude/skills; skills are not injected'],
  ['mcpTools', plan('access.mcp.servers[0]', { access: { mcp: { servers: [{ name: 'probe', def: { command: 'node' } }] } } }, 'refused'),
    'no MCP servers are attached (a node that needs MCP tools is refused)'],
  ['permissionRules', fact('rules'), 'guardrail allow/deny rules and the host-guard hook cannot be enforced (the host-guard preamble still is)'],
  ['subagentSystemPrompt', plan('delegation.sharedInstructions', { delegation: { sharedInstructions: 'probe' } }, 'dropped'),
    'the memory block reaches the main agent only; sub-agents get none'],
  ['turnBudget', plan('limits.turns', { limits: { turns: 1 } }, 'worca'), "no harness-native turn or spend cap; worca's own caps still apply"],
]);
const BY_KEY = new Map(GAPS.map(([key, how]) => [key, how]));

/**
 * Whether harness `name` lacks `key` (one of the gaps above). `adapterOf(name)` gives its adapter (engines/index.mjs
 * getEngine), whose plan answers on a local run.
 * @param {string} name
 * @param {string} key
 * @param {{adapterOf:(name:string)=>object}} o
 */
export function lacks(name, key, { adapterOf }) {
  const how = BY_KEY.get(key);
  if (!how) throw new TypeError(`harness gaps: unknown gap ${JSON.stringify(key)}`);
  if (how.lacks) return how.lacks(factsOf(name));
  const answer = planFor(name, how.partial, {}, { adapterOf }).find((a) => a.field === how.field)?.answer;
  return answer === how.answer;
}

/**
 * The gaps of harness `name`, in run-log order, each with what worca does instead.
 * @returns {Array<{key:string, instead:string}>}
 */
export function harnessGaps(name, { adapterOf }) {
  return GAPS.filter(([key]) => lacks(name, key, { adapterOf })).map(([key, , instead]) => ({ key, instead }));
}
