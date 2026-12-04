// src/shared/harness/index.mjs — every harness's facts (the harness contract, C2: plans/harness-contract-design.md),
// in list order. The one place a harness is described: engine-switch.mjs, model-env.mjs, connections.mjs, the CLI specs,
// the setup dialog and the readiness checks derive their tables from these files, and engines/index.mjs checks its
// adapter registry against them at load. Imports only the facts files, which import nothing: served to the browser.
//
// Fields of a facts file:
//   name, label        the harness's id and display name; shortLabel: the shorter name the role and job words use
//                      where the label is long ('Codex' for 'OpenAI Codex'), or null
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
//   signInProbe        worca reads its sign-in state (`claude auth status`): signed out, its steps and helper jobs
//                      with no model of their own stop, and a failed call can be put down to the sign-in
//   ownJobKeys         its step and helper models keep the settings keys they had before other harnesses (`steps`,
//                      `titleModel`, `autoWorkflowModel` …); every other harness's live under stepModels.<name> and
//                      utilityModels.<name>
//   modelEfforts       its effort choices are each model's own (the catalog row's `efforts`), not its `efforts` list
//                      mapped per model (model-env.mjs effortOn)
//   ownModelNames      it takes model ids of its own naming the catalog does not hold (Copilot: gpt-5.4,
//                      claude-sonnet-4.6, auto), so a model it runs is kept or handed over as named
//   brokered           the credential broker signs its model calls (it bills and revokes per person); with the broker
//                      on, a harness that signs in with its own credentials is refused
//   vendor             the maker its own sign-in's models come from ('anthropic', 'openai'), or null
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
//   helperCalls        {keepsCopy, deletesSession, files}: a Requirements helper call on it; files: it reads files with
//                      its own tools (helper calls and Chat), else through worca's read-only file server, locked down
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

// ── one fact each, for the places that used to compare a harness name ────────────────────────────────────────────
// Strict unless said otherwise: a missing name, 'mock' or an unknown one is no harness and has no fact, so each helper
// gives exactly what `name === '<that harness>'` gave (test/harness-facts.test.mjs checks every helper so).

/** The facts of `name` when it is a harness name, else null (no default for a missing name, unlike factsOf). */
const own = (name) => (typeof name === 'string' && Object.hasOwn(HARNESS_FACTS, name) ? HARNESS_FACTS[name] : null);

/** Whether `name` is the default harness (defaultHarness). A missing name is not: a caller that means "missing is the
 *  default" passes `name || defaultHarness()`. */
export const isDefaultHarness = (name) => name === defaultHarness();

/** Whether worca reads `name`'s sign-in state (its facts' signInProbe). */
export const probesSignIn = (name) => own(name)?.signInProbe === true;

/** Whether `name`'s step and helper models keep their own settings keys (its facts' ownJobKeys). */
export const keepsOwnJobKeys = (name) => own(name)?.ownJobKeys === true;

/** Whether `name` takes each model's own efforts (its facts' modelEfforts). */
export const takesModelEfforts = (name) => own(name)?.modelEfforts === true;

/** Whether `name` takes model ids of its own naming (its facts' ownModelNames). */
export const namesOwnModels = (name) => own(name)?.ownModelNames === true;

/** Whether the credential broker signs `name`'s model calls (its facts' brokered). */
export const brokerSigns = (name) => own(name)?.brokered === true;

/** The maker of the models `name`'s own sign-in serves (its facts' vendor), or null. */
export const vendorOf = (name) => own(name)?.vendor ?? null;

/** Whether `name` loads `.claude/rules` itself (its facts' instructionGlobs). A missing harness is the default one. */
export const loadsClaudeRules = (name) => (factsOf(name || defaultHarness())?.instructionGlobs || []).includes('.claude/rules/*.md');

/** Whether `name`'s Chat is wired but not yet locked down (its facts' chat.verified is false): it runs no Requirements
 *  helper call. Strict: a missing or unknown name is no harness. */
export const chatUnverified = (name) => own(name)?.chat?.verified === false;

/** The shorter name of `name` for role and job words (its facts' shortLabel), or null: use its label then. */
export const shortLabelOf = (name) => own(name)?.shortLabel ?? null;

/** Whether `name`'s empty model roles resolve to a worca default (its facts' roleDefaults). */
export const hasRoleDefaults = (name) => own(name)?.roleDefaults === true;

/** Whether an empty model role on `name` runs the tool's own default model (a harness whose facts' roleDefaults is
 *  false). */
export const runsOwnDefaultModel = (name) => own(name)?.roleDefaults === false;

/** Whether `name` can be pointed at no model endpoint (its facts' endpoint.verified is empty): a connection to it is
 *  its own sign-in only, with no endpoint fields. */
export const reachesNoEndpoint = (name) => own(name)?.endpoint?.verified?.length === 0;

/** Whether `name` calls a model endpoint itself, not through worca's gateway (its facts' endpoint.direct). */
export const reachesEndpointItself = (name) => (own(name)?.endpoint?.direct?.length ?? 0) > 0;

/** Whether `name` reports each sub-agent's tool calls through hooks (its facts' hookTelemetry). */
export const hasHookTelemetry = (name) => own(name)?.hookTelemetry === true;

/** Whether `harness` takes a catalog model's routing env (ANTHROPIC_BASE_URL …): it was checked on Anthropic Messages
 *  (its facts' endpoint.verified). Today Claude Code only. A missing harness is the default one. */
export function takesRoutingEnv(harness) {
  return (factsOf(harness || defaultHarness())?.endpoint?.verified || []).includes('anthropic-messages');
}

/** Whether `harness` reads files with its own tools (its facts' helperCalls.files: Claude Code's tool lists), rather than
 *  through worca's read-only file server, locked down. A missing harness is the default one. */
export function readsOwnFiles(harness) {
  return factsOf(harness || defaultHarness())?.helperCalls?.files === true;
}
