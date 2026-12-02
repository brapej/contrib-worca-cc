// src/core/claude-runner.mjs
// Spawn Claude Code headless and stream its events, with a fully offline MOCK
// mode that performs the same role-appropriate side effects so the whole
// pipeline can run end-to-end without spawning claude or spending tokens.
//
// ── MOCK MARKER PROTOCOL (shared with phases.mjs) ────────────────────────────
// In mock mode the runner does not call any model. Instead it reads simple
// markers embedded (one per line) in the `prompt` (and, as a fallback, the
// `systemPrompt`). The phases layer is responsible for emitting these markers.
//
//   MOCK_ROLE: <role>      one of:
//                            clarify | planner-plan |
//                            refiner | implementer | reviewer
//   MOCK_OUT: <path>       primary output artifact path (absolute)
//                          - clarify : clarify.json path
//                          - planner-plan    : plan .md path
//                          - refiner         : output -vN plan .md path
//                          - reviewer        : review .md path
//   MOCK_JSON: <path>      review json path (refiner + reviewer)
//   MOCK_CYCLE: <n>        loop cycle number (refiner + reviewer)
//   MOCK_IN: <path>        input plan path (refiner; optional, used to seed -vN)
//   MOCK_BASE: <name>      base slug (optional, used for nicer mock content)
//   MOCK_ASK: <path>       ask-then-resume questions file (per-step user
//                          questions). When present the mock writes ONE canned
//                          question there and STOPS (no role side effects); the
//                          resumed prompt carries no MOCK_ASK, so the role arm
//                          runs then.
//   MOCK_ASK_FORM: <json>  a ONE-LINE {"form","data"} payload. When present it is
//                          written verbatim instead of the canned {questions}
//                          body — to MOCK_ASK for a producer, to MOCK_OUT for the
//                          clarify role. Lets an offline mock agent exercise the
//                          ask-form protocol end to end.
//
// Markers are matched leniently: "KEY: value" anywhere at the start of a line,
// case-sensitive keys, value trimmed. Missing markers degrade gracefully.
// The mock is deterministic: blocking-issue counts decrease with cycle so the
// orchestrator's refine/review loops always terminate.
// ─────────────────────────────────────────────────────────────────────────────

import { envFlag } from './model-env.mjs';
import { runStep, _spawnTap } from './harness/run-step.mjs';
import { requestFromLegacy, unknownOptionKeys } from './harness/legacy.mjs';
export {
  buildClaudeArgs, buildEffortArgs, buildSettingsPayload, buildSettingsArgs, buildHookSettings, buildHookArgs,
  subagentHooksEnabled, debugSpawnEnabled, ARGV_INLINE_LIMIT, argvLength, redactArgvForLog,
  planClaudeInvocation, stageClaudeInvocation, extractResultCost, BENIGN_STDERR_PATTERNS, isBenignStderrLine, brokerRouteFor, isHookEvent,
} from './engines/claude.mjs';
export { DEFAULT_SIGKILL_GRACE_MS, sigkillGraceMs, buildSpawnEnv, cleanRunEnv, SPAWN_ENV_BASE } from './engines/spawn.mjs';
export { MOCK_WRITER_ROLES, MOCK_ROLE_CLARIFY, MOCK_ROLE_DECOMPOSER, MOCK_ROLE_MEMORY_DEFRAG, memoryDirsFromPrompt, mockSpawnLog, recordMockSpawn } from './engines/mock.mjs';

// Test seam (test/helpers/spawn-snapshot.mjs): the step runner's tap, re-exported where the snapshot net reads it.
export { _spawnTap };

/**
 * Whether mock mode is active. Driven by WORCA_MOCK or an explicit opts.mock
 * passed through by the orchestrator (handled by caller mapping mock->env or
 * by passing systemPrompt/prompt markers; we also honor a `mock` field).
 */
export function mockEnabled(opts) {
  if (opts && opts.mock) return true;
  return envFlag('WORCA_MOCK', 'ORCH_MOCK');
}

/**
 * Run Claude headless (or the mock). Streams events via onEvent and resolves
 * with the accumulated assistant/result text and the process exit code.
 *
 * @param {object} o
 * @param {string} o.cwd                 working directory for claude
 * @param {string} [o.systemPrompt]      appended system prompt (or the replacing one, see systemPromptMode)
 * @param {'append'|'replace'} [o.systemPromptMode]  'replace' ⇒ systemPrompt REPLACES Claude Code's own
 *   (--system-prompt / staged --system-prompt-file; Requirements A1.1). Anything else, absent included ⇒
 *   today's --append-system-prompt(-file), argv byte-identical. The host-guard preamble heads it either way.
 * @param {string} o.prompt              the user prompt (-p)
 * @param {string[]} [o.allowedTools]    e.g. ["Read","Write","Edit","Bash"]
 * @param {string} [o.permissionMode]    e.g. "acceptEdits"
 * @param {string} [o.model]             optional model id
 * @param {boolean} [o.cliDefault]       true ⇒ "Let Codex decide" (#1450): codex names no model. Other engines ignore it.
 * @param {string} [o.effort]            optional reasoning effort
 * @param {(e:{type:string})=>void} [o.onEvent]  receives the normalized event vocabulary
 *   (src/core/engines/events.mjs), never raw stream-json envelopes — unless `rawEvents`
 * @param {boolean} [o.rawEvents]  true ⇒ onEvent gets the Claude runner's raw envelopes (`{type, raw, costUsd?}`,
 *   `{type:'session'}`, `{type:'hook-event', raw}`, `{type:'log'}`, `{type:'stderr'}`) instead. A session host turn only
 *   (session-host.mjs): its demux routes them. Absent on every other spawn, so their events are unchanged.
 * @param {AbortSignal} [o.signal]
 * @param {string} [o.resumeSessionId]   resume a previous claude session (--resume)
 * @param {string} [o.bin]               claude binary (default "claude")
 * @param {boolean} [o.mock]             force mock mode
 * @param {string} [o.mcpConfigPath]     §5.5 generated <runRoot>/mcp.json (--mcp-config)
 * @param {string[]} [o.mcpServerGrants] §5.3 `mcp__<server>` grants unioned into --allowedTools
 * @param {{deny?:string[],allow?:string[],ask?:string[]}} [o.permissionRules] guardrail permission
 *   rules merged into the single `--settings` payload (absent => argv unchanged)
 * @param {boolean} [o.envScrub]         guardrail: spawn with a minimal env instead of
 *   inheriting process.env (absent/false => spawn inherits, today's behavior)
 * @param {string[]} [o.envAllowlist]    guardrail: extra env var names to keep under scrub
 * @param {Record<string,string>} [o.modelEnv] per-model routing env (design §4.4), merged
 *   LAST over the spawn env (it survives scrub and wins collisions — explicit operator
 *   config outranks ambient-env hygiene); reserved keys are re-dropped here defensively.
 *   An ANTHROPIC_MODEL key is the WIRE id (#374): it replaces `model` in the spawned
 *   `--model` flag, while `model` (the catalog id) stays worca's handle everywhere else
 * @param {string[]} [o.workspaceWriteTargets] §8.10 MOCK-ONLY member checkouts the mock
 *   implementer writes into instead of `cwd` (empty/absent => today's cwd behavior).
 *   Never reaches argv: `runClaudeProcess` ignores it by construction.
 * @param {string[]} [o.tools]              --tools <list>: the built-in tool allowlist ([] ⇒ `--tools ""`,
 *   no built-ins at all; MCP tools are unaffected). Absent ⇒ flag omitted (claude defaults).
 * @param {boolean} [o.strictMcpConfig]     --strict-mcp-config: only --mcp-config servers load
 * @param {{logFile: string}} [o.tryGuard]  workflow tests 3a: a try's outward guard
 * @param {boolean} [o.pluginsOff]           workflow tests 3b: a Pretend try's spawn: carry the person's sign-in only (D71)
 * @param {boolean} [o.runLoadsUserSettings] a Pretend try's spawn: a normal run of it loads the user settings (Task 5, M11)
 * @param {string[]} [o.settingSources]     --setting-sources <list> (e.g. ['project'] drops user hooks/plugins/skills)
 * @param {boolean} [o.disableSlashCommands] --disable-slash-commands
 * @param {boolean} [o.includePartialMessages] --include-partial-messages (stream_event text deltas)
 * @param {number} [o.maxTurns]             --max-turns <n> (positive safe integer; else omitted)
 * @param {number|null} [o.maxBudgetUsd]    --max-budget-usd <n> (finite > 0; null/else omitted)
 * @param {string} [o.appendSubagentSystemPrompt] --append-subagent-system-prompt <text> (Task children only)
 * @param {string[]} [o.addDirs]            --add-dir <dir> per entry (Ask Worca's memory mount and every pipeline spawn's writable memory copy; the CLI loads <dir>/.claude/rules only with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1 in the env — memory-deps.mjs / spawn.mjs set it)
 *   All nine are Ask Worca sandbox options (ask-worca-design.md §6.3) and default-off.
 * @param {number} [o.argvInlineLimit]     override ARGV_INLINE_LIMIT (GH #380; tests force the staged path)
 * @param {string[]} [o.disallowedTools]   --disallowedTools <list>: built-ins withheld from this spawn
 *   (model bridge §5.3: WebSearch/WebFetch for a translated model). Absent/empty ⇒ flag omitted.
 * @param {Record<string, object>} [o.agents]  run-scoped sub-agent definitions (--agents; phases.mjs investigatorAgents)
 * @param {string[]} [o.pluginDirs]  --plugin-dir <dir> per entry (skills registry §4.1: one generated plugin per set,
 *   materializeSkillMount). Absent/empty/non-strings ⇒ nothing emitted.
 * @param {object} [o.extraSettings]  merged into the one --settings payload (skills registry §4.1: Ask's
 *   `disableSkillShellExecution`); never replaces `permissions` / `hooks`. Absent ⇒ unchanged.
 * @param {string} [o.readGuard] A8: the one file a Requirements read may open (file-read-guard.mjs); absent ⇒ argv unchanged.
 *   Claude only: any other engine throws rather than run unguarded. The result then carries `readGuardDecisions`.
 * @param {{allowedDirs:string[]}} [o.writeGuard] Design: the folders a Design agent may write (design/write-guard.mjs, a
 *   fail-closed PreToolUse hook on the write tools); absent ⇒ argv unchanged. Claude only: any other engine throws.
 * @param {boolean} [o.noSessionPersistence] A8: true ⇒ --no-session-persistence (Claude Code saves no session
 *   transcript of the call; Requirements file reads, asks and the brief look). Claude only; absent ⇒ argv unchanged.
 * @param {Record<string,string>} [o.spawnEnv]  run-level spawn env (wsmap D9: runOpts sets
 *   CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY on every fan-out node, and CLAUDE_CODE_DISABLE_BACKGROUND_TASKS
 *   on the scan's two). Merged OVER the guardrail env and UNDER modelEnv (a catalog entry that sets the
 *   same key wins); string values only, reserved keys (isReservedModelEnvKey) dropped (cleanRunEnv).
 *   Absent ⇒ the spawn env is byte-identical.
 * @param {string[]} [o.redactValues]  secret values to redact (MCP registry §5.5.3: the spawn's registry secrets):
 *   every event, the result text and error messages, on the direct and the broker path. Absent ⇒ unchanged.
 * @returns {Promise<{text:string, exitCode:number}>}
 * An option outside these (harness/legacy.mjs LEGACY_OPTION_KEYS) is named once and ignored; with
 * WORCA_STRICT_OPTIONS set it throws.
 */
export async function runClaude(o = {}) {
  if (_spawnTap.fn) _spawnTap.fn('caller', o);
  // The harness contract (plans/harness-contract-design.md): these options become one step request, and the step runner
  // hands each adapter what it got before (harness/legacy.mjs, scaffolding until every caller builds requests).
  // An option the runner does not read was dropped without a word before; now it is named.
  const unknown = unknownOptionKeys(o);
  if (unknown.length) {
    if (envFlag('WORCA_STRICT_OPTIONS')) throw new TypeError(`runClaude: unknown option${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => JSON.stringify(k)).join(', ')}`);
    for (const k of unknown) {
      if (warnedKeys.has(k)) continue;
      warnedKeys.add(k);
      console.warn(`[worca] runClaude: unknown option ${JSON.stringify(k)} is ignored`);
    }
  }
  return runStep(requestFromLegacy(o));
}
const warnedKeys = new Set();
