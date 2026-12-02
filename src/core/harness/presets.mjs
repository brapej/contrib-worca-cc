// src/core/harness/presets.mjs — the step requests worca's own helper calls share (the harness contract, step 5): one
// shape for every harness, where each caller used to branch on the harness. A harness reads what it holds of it
// (its plan, engines/<name>-plan.mjs): Claude Code turns "no tool of any kind" into `--tools ""` and a strict MCP config,
// Codex and Copilot into a read-only sandbox.
import { makeRequest } from './request.mjs';
import { legacyFromRequest } from './legacy.mjs';
import { defaultHarness, factsOf } from '../../shared/harness/index.mjs';
import { planFor, refusals } from './plan.mjs';

/** No built-in tool of any kind, and no MCP server but those named (none). */
export const NO_TOOLS_ACCESS = Object.freeze({ level: 'read', shell: false, search: false, web: false, subagents: false, skills: false,
  mcp: Object.freeze({ only: true }) });

const some = (x) => { const out = {}; for (const [k, v] of Object.entries(x)) if (v !== undefined) out[k] = v; return Object.keys(out).length ? out : undefined; };

/**
 * A tool-less text call over untrusted text (a helper job: the overview, the PR description, PR comment triage …): no
 * built-in tool and no MCP server, read-only where the harness has a read-only mode, the project's setting sources only
 * on Claude Code when `projectSettingsOnly` (the user's hooks and output style change how the model answers).
 * @param {{harness?:string, cwd:string, systemPrompt:string, prompt:string, model?:string, effort?:string, modelEnv?:object,
 *   signal?:AbortSignal, onEvent?:Function, bin?:string, mock?:boolean, envScrub?:boolean, envAllowlist?:string[],
 *   permissionMode?:string, kind?:string, projectSettingsOnly?:boolean, level?:'read'|'write'}} o  `level`: 'write' for a
 *   harness whose plan refuses a read-only call (readOnlyHolds); the call still offers no tool
 * @returns {Readonly<object>} a step request
 */
export function textCallRequest(o) {
  const named = o.harness && o.harness !== defaultHarness();
  const access = o.level && o.level !== 'read' ? { ...NO_TOOLS_ACCESS, level: o.level } : NO_TOOLS_ACCESS;
  return makeRequest({
    // The default harness is named by no option, as runClaude's callers always did.
    harness: named ? o.harness : undefined,
    bin: o.bin,
    task: some({ instructions: o.systemPrompt, prompt: o.prompt }),
    workspace: some({ cwd: o.cwd }),
    // Claude Code has no sandbox: its read-only call is no tool at all, so it names none (the older options' marker).
    access: named ? access : { ...access, sandbox: null },
    model: some({ id: o.model, effort: o.effort, env: o.modelEnv }),
    isolation: some({ cleanEnv: o.envScrub, envAllow: o.envAllowlist }),
    observe: some({ onEvent: o.onEvent }),
    control: some({ signal: o.signal }),
    billing: some({ kind: o.kind }),
    extras: { claude: some({ permissionMode: o.permissionMode, toolLists: { allowed: [] }, settingSources: o.projectSettingsOnly ? ['project'] : undefined }) },
    test: some({ mock: o.mock }),
  });
}

/** Whether `harness` takes a catalog model's routing env (ANTHROPIC_BASE_URL …): it was checked on Anthropic Messages
 *  (its facts' endpoint.verified). Today Claude Code only. A missing harness is the default one. */
export function takesRoutingEnv(harness) {
  return (factsOf(harness || defaultHarness())?.endpoint?.verified || []).includes('anthropic-messages');
}

/** Whether `harness` reads the files of a helper call with its own tools (its facts' helperCalls.files: Claude Code's
 *  tool lists), rather than through worca's read-only file server, locked down. A missing harness is the default one. */
export function readsOwnFiles(harness) {
  return factsOf(harness || defaultHarness())?.helperCalls?.files === true;
}

/**
 * Whether `harness` holds a read-only call (its plan does not refuse `access.level: 'read'`): Claude Code, Codex and
 * Copilot today; the harnesses with no read-only mode refuse it.
 * @param {string} harness
 * @param {(name:string)=>object} adapterOf  engines/index.mjs getEngine
 */
export function readOnlyHolds(harness, adapterOf) {
  return !refusals(planFor(harness || defaultHarness(), { access: { level: 'read' } }, {}, { adapterOf })).length;
}

/**
 * The older options of a text call, for a caller whose runner is still runClaude-shaped (an injected test runner).
 * Every harness gets the same options; each reads its own (harness/legacy.mjs).
 */
export const textCallOptions = (o) => legacyFromRequest(textCallRequest(o));
