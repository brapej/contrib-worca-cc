// src/shared/harness/index.mjs — every harness's facts (the harness contract, C2: plans/harness-contract-design.md),
// in list order. The one place a harness is described: engine-switch.mjs, model-env.mjs, connections.mjs, the CLI specs,
// the setup dialog and the readiness checks derive their tables from these files, and engines/index.mjs checks its
// adapter registry against them at load. Imports only the facts files, which import nothing: served to the browser.
//
// Fields of a facts file:
//   name, label        the harness's id and display name
//   beta               every harness picker marks it
//   models             it owns catalog models
//   cost               its runs report a cost (else a cost shows as unknown, never $0.00); costKind: how
//                      ('reported' by the CLI, 'priced' by worca from its tokens, 'none')
//   subagents          its adapter can run native sub-agents
//   allowedTools       it holds a role's tool list (else it runs its own tool set)
//   hookTelemetry      it reports each sub-agent's tool calls through hooks
//   streamEvents       it streams output as it works (else progress shows when the step ends)
//   helpers            it runs a run's helper jobs itself (else Claude Code does); helperSlots: it has helper model
//                      slots of its own; roleDefaults: its empty model roles resolve to a worca default
//   signin             its models connect through its own sign-in only (no env, no endpoint)
//   chat               {images, pdfs, verified?}: Chat on it; verified:false = wired, not yet locked down
//   sandbox            a remote execution sandbox (E2B) runs it
//   design             Design builds on it
//   rules              how far it holds guardrail deny rules: 'all' | 'partly' | 'none'
//   cli                {bin, envVar, label, windows, allowNode, verifiedOn, minVersion, helpArgs, flags,
//                      chatOnlyFlags, update}: its CLI (engines/cli-specs.mjs, engines/cli-support.mjs)
//   efforts            the reasoning efforts it takes
//   signIn             {label, note}: how its sign-in is named, and the note for an own-sign-in model
//   modelIdHint        why a model id does not fit it (provider/model), or null
//   session            {prefix, lostConversation, cumulativeCost, sessionSumUsage, subagentsVerified}
//   instructionFiles, instructionGlobs   the project files it reads as instructions
//   helperCalls        {keepsCopy, deletesSession, files}: a Requirements helper call on it
//   speaks             the model APIs its CLI can be pointed at; endpoint.verified: those its CLI was checked against at an
//                      endpoint; endpoint.gateway: worca's gateway fronts checked by a live run with it (a reach is
//                      switched on here); endpoint.direct: the provider APIs it reaches itself, without the gateway
//   drivers            how worca drives it ('cli'; 'acp' where built)
import claude from './facts/claude.mjs';
import codex from './facts/codex.mjs';
import copilot from './facts/copilot.mjs';
import cursor from './facts/cursor.mjs';
import gemini from './facts/gemini.mjs';
import goose from './facts/goose.mjs';
import opencode from './facts/opencode.mjs';
import qwen from './facts/qwen.mjs';

/** Every harness's facts by name, in list order (Claude Code first). */
export const HARNESS_FACTS = Object.freeze({ claude, codex, copilot, cursor, gemini, goose, opencode, qwen });

/** The harness names, in list order. */
export const harnessNames = Object.freeze(Object.keys(HARNESS_FACTS));

/** The facts of `name` (a missing name is Claude Code), or null for an unknown one. */
export function factsOf(name) {
  const n = name || 'claude';
  return Object.hasOwn(HARNESS_FACTS, n) ? HARNESS_FACTS[n] : null;
}

/** The harness a run takes when nothing names one. */
export const defaultHarness = () => 'claude';

/** The names of the harnesses whose facts pass `pick`, in list order. */
export const harnessesWhere = (pick) => Object.freeze(harnessNames.filter((n) => pick(HARNESS_FACTS[n])));
