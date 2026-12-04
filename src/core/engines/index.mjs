// src/core/engines/index.mjs
// The engine registry: the only way to get a runner. An unknown name is a hard
// error at run start, never a silent fallback; mock mode (WORCA_MOCK or
// opts.mock) resolves every known engine to the offline mock. An adapter is
// {name, capabilities, run, classifyError[, preflight, unenforcedRules, partialRules,
// ruleReach, ruleKind, unattachableMcp, chat]}: see the codex, copilot, cursor, gemini, goose, opencode and qwen entries below.
import { harnessNames, HARNESS_FACTS } from '../../shared/harness/index.mjs';
import { claudePlan } from './claude-plan.mjs';
import { claudeConnect } from './claude-connect.mjs';
import { codexConnect } from './codex-connect.mjs';
import { gatewayConnectFor } from './gateway-connect.mjs';
import { codexPlan } from './codex-plan.mjs';
import { copilotPlan } from './copilot-plan.mjs';
import { cursorPlan } from './cursor-plan.mjs';
import { geminiPlan } from './gemini-plan.mjs';
import { goosePlan } from './goose-plan.mjs';
import { opencodePlan } from './opencode-plan.mjs';
import { qwenPlan } from './qwen-plan.mjs';
import { runClaudeAdapter, claudeInput, claudeCapabilities, claudePrepare } from './claude.mjs';
import { runMock, mockInput } from './mock.mjs';
import { normalizingOnEvent } from './claude-events.mjs';
import { classifyError } from '../recoverable-error.mjs';
import { runCodexProcess, codexInput, codexCapabilities, classifyCodexError, codexPreflight, unenforcedRules, partialRules, codexMcpProblems, CODEX_COMMAND_RULE_REACH, codexChat } from './codex.mjs';
import * as copilot from './copilot.mjs';
import { runCursorProcess, cursorInput, cursorCapabilities, classifyCursorError, cursorPreflight,
  unenforcedRules as cursorUnenforced, partialRules as cursorPartial, CURSOR_RULE_TERMS, cursorChat } from './cursor.mjs';
import * as gemini from './gemini.mjs';
import * as goose from './goose.mjs';
import * as opencode from './opencode.mjs';
import * as qwen from './qwen.mjs';

export { CAPABILITY_KEYS, CAPABILITY_FALLBACKS, describeUnattachableMcp } from './capabilities.mjs';
// #1144: the server boot reaps the agent process groups (superviseSpawn) a SIGKILLed host left running.
export { reapAgentGroupsAtBoot } from '../agent-groups.mjs';

/** Every adapter's run() emits the normalized vocabulary (src/core/engines/events.mjs).
 *  The Claude runner and the mock still build stream-json envelopes internally;
 *  the Claude normalizer turns them into that vocabulary here, once. */
const normalized = (run) => (opts, turn = {}) => {
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  // One throwing listener call must not swallow the rest of that frame's events.
  const safe = (e) => { try { onEvent(e); } catch { /* listener errors never break the stream */ } };
  // A session host turn (session groups, Task 39) reads the RAW envelopes: its demux routes them itself (runStep's turn).
  return run({ ...opts, onEvent: turn?.rawEvents === true ? safe : normalizingOnEvent(safe) }, turn);
};

/** Stored session ids of other engines are engine-qualified (`codex:<thread>`);
 *  Claude's are bare UUIDs. Never hand another engine's session to `--resume`. */
const claudeRun = normalized(runClaudeAdapter);
function runClaudeEngine(opts, turn) {
  if (typeof opts.resumeSessionId === 'string' && /^[a-z]+:/.test(opts.resumeSessionId)) {
    try { opts.onEvent?.({ type: 'stderr', stream: 'err', text: `[worca] claude: stored session ${JSON.stringify(opts.resumeSessionId.slice(0, 16))}… belongs to another engine — starting a fresh session` }); } catch { /* listener errors never break the stream */ }
    return claudeRun({ ...opts, resumeSessionId: undefined }, turn);
  }
  return claudeRun(opts, turn);
}

/** A gateway connection (engines/gateway-connect.mjs) onto an adapter's own options: its endpoint hook (`probe`), the env
 *  it adds (`connectEnv`), the model id its CLI is handed and the secrets it redacts. Codex reads `connected` itself.
 *  Every other option is handed on as it came; `wraps` is the adapter's own process function. */
function withConnected(run) {
  const connectedRun = (opts) => {
    const { connected, ...rest } = opts;
    if (!connected || !Object.keys(connected).length) return run(rest);
    return run({ ...rest, ...(connected.probe ? { probe: connected.probe } : {}), ...(connected.env ? { connectEnv: connected.env } : {}),
      ...(connected.model ? { model: connected.model } : {}),
      redactValues: [...(rest.redactValues || []), ...(connected.secrets || [])] });
  };
  return Object.assign(connectedRun, { wraps: run });
}

// `reads`: the options of a step request this adapter reads (harness/legacy.mjs adapterOptions); nothing else reaches
// it. Claude Code reads them all (its flags are the older options' own); the others read worca's own deny rules
// (`rules`, harness/rules.mjs), never Claude Code's list.
const CODEX_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'addDirs', 'writableDirs', 'images', 'rules', 'allowedTools', 'agents', 'appendSubagentSystemPrompt', 'cliDefault', 'execEnv', 'connected']);
const COPILOT_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'addDirs', 'writableDirs', 'rules', 'allowedTools', 'agents', 'appendSubagentSystemPrompt', 'execEnv', 'connected']);
const CURSOR_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'rules', 'noGit', 'execEnv']);
const GOOSE_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'connected']);
const OPENCODE_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'rules', 'allowedTools', 'appendSubagentSystemPrompt', 'serverAliasSeed', 'connected']);
const GEMINI_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'addDirs', 'writableDirs', 'rules', 'noGit', 'connected']);
const QWEN_READS = Object.freeze(['cwd', 'systemPrompt', 'prompt', 'model', 'onEvent', 'signal', 'bin', 'resumeSessionId', 'access', 'envScrub', 'envAllowlist', 'asAgent', 'mcpConfigPath', 'spawnEnv', 'redactValues', 'maxTurns', 'tryGuard', 'effort', 'addDirs', 'writableDirs', 'rules', 'noGit', 'connected']);
// `prepare(request)`: the harness's own step before a real spawn (harness/run-step.mjs); resolves the spawn's extraSettings.
// `plan(request, ctx)`: how far it holds each field of a step request (harness/plan.mjs; engines/<name>-plan.mjs).
// `connect(connection, {tag})`: what points its CLI at a model's connection (harness/connection.mjs).
const claudeAdapter = Object.freeze({ name: 'claude', plan: claudePlan, input: claudeInput, capabilities: claudeCapabilities, run: runClaudeEngine, classifyError, prepare: claudePrepare, connect: claudeConnect });
// codex emits the normalized vocabulary itself (engines/codex.mjs). `preflight` is the
// optional run-start check (the binary runs and is signed in); the Claude adapter has
// its own (preflight.mjs).
// `unenforcedRules(rules)`: the deny rules this engine cannot hold (the run gate refuses those unless allowed);
// an engine without it holds every rule its `permissionRules` capability says it can.
// `partialRules(rules)`: the deny rules it holds only in part (codex: command rules); the gate refuses those
// unless allowed too, and the spawn still applies them; `ruleReach` says in words how far those rules reach, and
// `ruleKind` what those rules are on this engine (the gate and the run log name them so).
// `unattachableMcp(servers)`: the --mcp-config servers this engine cannot attach, as `{name, reason}` (reasons:
// capabilities.mjs describeUnattachableMcp); the run gate refuses a registry copy among them and warns about the rest.
// An engine without it attaches what Claude Code does.
// `chat`: the adapter's chat descriptor (engines/chat-descriptor.mjs) — Chat runs on it, locked down (engines/chat.mjs).
const codexAdapter = Object.freeze({ name: 'codex', connect: codexConnect, plan: codexPlan, reads: CODEX_READS, input: codexInput, capabilities: codexCapabilities, run: runCodexProcess, classifyError: classifyCodexError, preflight: codexPreflight,
  unenforcedRules, partialRules, ruleReach: CODEX_COMMAND_RULE_REACH, ruleKind: 'command rules', unattachableMcp: codexMcpProblems, chat: codexChat });
// The GitHub Copilot CLI (engines/copilot.mjs): emits the normalized vocabulary itself, like codex.
const copilotAdapter = Object.freeze({ name: 'copilot', connect: gatewayConnectFor('copilot'), plan: copilotPlan, reads: COPILOT_READS, input: copilot.copilotInput, capabilities: copilot.copilotCapabilities, run: withConnected(copilot.runCopilotProcess),
  classifyError: copilot.classifyCopilotError, preflight: copilot.copilotPreflight, unenforcedRules: copilot.unenforcedRules,
  partialRules: copilot.partialRules, ruleReach: copilot.COPILOT_COMMAND_RULE_REACH, ruleKind: 'command and write rules',
  unattachableMcp: copilot.copilotMcpProblems, chat: copilot.copilotChat });
// cursor emits the normalized vocabulary itself (engines/cursor.mjs). Every rule it is given is partial (cursorRulePlan).
const cursorAdapter = Object.freeze({ name: 'cursor', plan: cursorPlan, reads: CURSOR_READS, input: cursorInput, capabilities: cursorCapabilities, run: runCursorProcess, classifyError: classifyCursorError,
  preflight: cursorPreflight, unenforcedRules: cursorUnenforced, partialRules: cursorPartial,
  ruleReach: CURSOR_RULE_TERMS.reach, ruleKind: CURSOR_RULE_TERMS.kind, chat: cursorChat });
// Gemini CLI and Qwen Code (engines/gemini.mjs, engines/qwen.mjs on the shared engines/gemini-family.mjs runner):
// emit the normalized vocabulary themselves; command rules (and Gemini's path rules) are partial.
const geminiAdapter = Object.freeze({ name: 'gemini', connect: gatewayConnectFor('gemini'), plan: geminiPlan, reads: GEMINI_READS, input: gemini.geminiInput, capabilities: gemini.geminiCapabilities, run: withConnected(gemini.runGeminiProcess),
  classifyError: gemini.classifyGeminiError, preflight: gemini.geminiPreflight, unenforcedRules: gemini.unenforcedRules,
  partialRules: gemini.partialRules, ruleReach: gemini.GEMINI_RULE_TERMS.reach, ruleKind: gemini.GEMINI_RULE_TERMS.kind, chat: gemini.geminiChat });
// Goose (engines/goose.mjs) emits the normalized vocabulary itself. It holds no permission rule (capability false).
const gooseAdapter = Object.freeze({ name: 'goose', connect: gatewayConnectFor('goose'), plan: goosePlan, reads: GOOSE_READS, input: goose.gooseInput, capabilities: goose.gooseCapabilities, run: withConnected(goose.runGooseProcess),
  classifyError: goose.classifyGooseError, preflight: goose.goosePreflight, unattachableMcp: goose.gooseMcpProblems, chat: goose.gooseChat });
// OpenCode (engines/opencode.mjs) emits the normalized vocabulary itself; its rules ride OPENCODE_CONFIG_CONTENT.
const opencodeAdapter = Object.freeze({ name: 'opencode', connect: gatewayConnectFor('opencode'), plan: opencodePlan, reads: OPENCODE_READS, input: opencode.opencodeInput, capabilities: opencode.opencodeCapabilities, run: withConnected(opencode.runOpencodeProcess),
  classifyError: opencode.classifyOpencodeError, preflight: opencode.opencodePreflight, unenforcedRules: opencode.unenforcedRules,
  partialRules: opencode.partialRules, ruleReach: opencode.OPENCODE_RULE_TERMS.reach, ruleKind: opencode.OPENCODE_RULE_TERMS.kind, chat: opencode.opencodeChat });
const qwenAdapter = Object.freeze({ name: 'qwen', connect: gatewayConnectFor('qwen'), plan: qwenPlan, reads: QWEN_READS, input: qwen.qwenInput, capabilities: qwen.qwenCapabilities, run: withConnected(qwen.runQwenProcess),
  classifyError: qwen.classifyQwenError, preflight: qwen.qwenPreflight, unenforcedRules: qwen.unenforcedRules,
  partialRules: qwen.partialRules, ruleReach: qwen.QWEN_RULE_TERMS.reach, ruleKind: qwen.QWEN_RULE_TERMS.kind, chat: qwen.qwenChat });
// The mock stands in for Claude in tests and smokes, so it declares Claude's map.
const mockAdapter = Object.freeze({ name: 'mock', input: mockInput, capabilities: claudeCapabilities, run: normalized(runMock), classifyError });

const ENGINES = new Map([
  ['claude', claudeAdapter],
  ['codex', codexAdapter],
  ['copilot', copilotAdapter],
  ['cursor', cursorAdapter],
  ['gemini', geminiAdapter],
  ['goose', gooseAdapter],
  ['opencode', opencodeAdapter],
  ['qwen', qwenAdapter],
  ['mock', mockAdapter],
]);

// The registry and the harness facts (src/shared/harness) name the same harnesses in the same order: a harness added to
// one and not the other stops worca at load, not at the first run on it.
{
  const registered = [...ENGINES.keys()].filter((n) => n !== 'mock');
  if (registered.join(',') !== harnessNames.join(',')) {
    throw new Error(`engines/index.mjs: the adapters (${registered.join(', ')}) and the harness facts (${harnessNames.join(', ')}) differ`);
  }
}

/**
 * @param {string} [name]  engine name; blank means 'claude'
 * @param {{mock?: boolean}} [o]
 */
export function getEngine(name = 'claude', { mock = false } = {}) {
  const key = typeof name === 'string' && name.trim() ? name.trim() : 'claude';
  const engine = ENGINES.get(key);
  if (!engine) throw new Error(`unknown engine "${key}" (known: ${[...ENGINES.keys()].join(', ')})`);
  return mock ? mockFor(engine) : engine;
}

const mocks = new Map();
/** The offline mock standing in for `engine` (the harness contract C7): it runs the mock, and carries the plan,
 *  capabilities and facts of the harness it stands in for, so a mock run shows that harness's gaps, not Claude Code's. */
function mockFor(engine) {
  if (engine === mockAdapter) return mockAdapter;
  if (!mocks.has(engine.name)) {
    mocks.set(engine.name, Object.freeze({ ...mockAdapter, standsIn: engine.name, capabilities: engine.capabilities,
      ...(engine.plan ? { plan: engine.plan } : {}), facts: HARNESS_FACTS[engine.name] }));
  }
  return mocks.get(engine.name);
}

/**
 * The engine a run's agent nodes use (CLI --engine, the harness's `claude.engine`): a
 * real adapter by name. The mock is not one; it stands in for Claude under --mock /
 * WORCA_MOCK only. Throws on an unknown name or 'mock'.
 * @returns {string} the adapter's name
 */
export function selectRunEngine(name = 'claude') {
  const engine = getEngine(name);
  if (engine.name === 'mock') {
    throw new Error(`"mock" is not a run engine (choose one of: ${[...ENGINES.keys()].filter((k) => k !== 'mock').join(', ')}); the offline mock runs under --mock`);
  }
  return engine.name;
}

export function listEngines() {
  return [...ENGINES.values()];
}
