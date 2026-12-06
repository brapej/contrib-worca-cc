// src/core/engines/session-dispatch.mjs — NEW. Task 27 writes only this part; Task 31 appends the rest below it.
// The session host's dispatch contract (session groups, spec §5). A main agent that did not dispatch as told raises
// SessionHostError; its stamped errorClass is what classifyError returns (recoverable-error.mjs:27: a stamp is authoritative).
import { makeRequest, withRequest } from '../harness/request.mjs';
import { accessFromLegacy, mcpServersOf } from '../harness/access.mjs';

/** Watchdog codes (C1, C11, C20, Task 41). Every one classifies as `session_host`. */
export const SESSION_HOST_CODES = Object.freeze(['SESSION_HOST_NO_DISPATCH', 'SESSION_HOST_MULTI_DISPATCH', 'SESSION_HOST_STRAY_TOOL',
  'SESSION_HOST_VANISHED', 'SESSION_HOST_CAP', 'SESSION_HOST_BUDGET']);

export class SessionHostError extends Error {
  /** @param {string} code one of SESSION_HOST_CODES  @param {string} message  @param {object} [detail] ids, names and counts only */
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'SessionHostError';
    this.code = code;
    this.detail = detail;
    this.errorClass = 'session_host';   // C1: the failure-policy row `session_host`, whatever the message says
  }
}

export const isSessionHostError = (e) => e instanceof SessionHostError;

/** Hard limit of one host turn (Global Constraints). */
export const HOST_MAX_TURNS = 4;
/** S3 / Task 11 may set 'agent-only' (the host keeps only Agent/Task). */
export const HOST_TOOLS_MODE = 'union';
/** Definition fields the CLI rejects (S2). */
export const DROP_DEFINITION_FIELDS = [];
/** Does a child inherit the host's --model / --effort when its definition names none (S2; C26)? */
export const CHILD_INHERITS_PARENT = Object.freeze({ model: true, effort: true });
/** Permission-free built-ins an ungrouped member sees (S2; C32). */
export const MEMBER_BASE_TOOLS = Object.freeze(['TodoWrite']);
/** C4: the member's system prompt and its task prompt, joined in ONE definition prompt; the child's user message. */
export const BRIEF_DIVIDER = '\n\n<!-- worca: step brief -->\n\n';
export const CHILD_PROMPT = 'Begin your step.';

/** The host's system prompt (spec §5): one foreground dispatch per user message, then DONE. */
export const HOST_CONTRACT = [
  'You are the main agent of a worca session. You never do the work yourself.',
  'Each user message names exactly one sub-agent. Call the Agent tool exactly once, in the foreground, with that subagent_type, '
    + 'a short description and the prompt "Begin your step.", and with no other parameter. Never call any other tool. '
    + 'Never run it in the background. Never summarize, check or redo its work, and never answer from earlier turns: when a '
    + 'message says to dispatch, dispatch, even if an earlier attempt exists. When the sub-agent returns, reply with the '
    + 'single word DONE and call nothing else.',
].join('\n');

const HOST_DISPATCH_TOOLS = Object.freeze(['Agent', 'Task']);
/** The member's run-level options a host spawn keeps unchanged; everything else is set below or dropped. */
const RUN_LEVEL_FIELDS = Object.freeze(['cwd', 'mcpConfigPath', 'mcpServerGrants', 'mcpjsonProjectDir', 'noGit', 'workspaceWriteTargets',
  'permissionMode', 'addDirs', 'writableDirs', 'modelEnv', 'redactValues', 'disallowedTools', 'appendSubagentSystemPrompt', 'pluginDirs',
  'memoryLoadLog', 'permissionRules', 'envScrub', 'envAllowlist', 'asAgent', 'bin', 'engine', 'mock',
  // Workflow tests 3b, Task 5 (security review M5): a Pretend try's host spawn stays one (no user settings, the try guard).
  'pluginsOff', 'runLoadsUserSettings', 'tryGuard']);
/** M5: what else a Pretend try's host keeps (only its own MCP config, its sources, Worca's extra settings). Flag-off review:
 *  an ordinary host does not take them, so a session group behaves as it did before workflow tests. */
const TRY_HOST_FIELDS = Object.freeze(['settingSources', 'strictMcpConfig', 'extraSettings']);
/** C32: a definition always carries these, whatever S2 asks to drop (`tools` is never omitted). */
const KEEP_DEFINITION_FIELDS = new Set(['description', 'prompt', 'tools']);
const uniq = (...lists) => [...new Set(lists.flat().filter((t) => typeof t === 'string' && t))];

/** Unique per attempt (C31); starts `worca-x-` because every executionId starts `x:` (isMemberDispatch, sessions.mjs). */
export const agentTypeFor = (executionId, attempt) => `worca-${String(executionId).replace(/[^A-Za-z0-9_-]+/g, '-')}-a${attempt}`;
export const dispatchIdFor = (executionId, attempt) => `d:${executionId}:a${attempt}`;
export const turnIdFor = (sid, n) => `t:${sid}:${n}`;
/** The host's user message for one dispatch (verify major 2: it asks for the description the Agent tool requires). */
export const dispatchMessage = ({ agentType, label }) =>
  `Dispatch sub-agent ${agentType} (${label}) now: call the Agent tool once, in the foreground, with subagent_type "${agentType}", `
  + `a short description, the prompt "${CHILD_PROMPT}" and no other parameter. Dispatch again even if an earlier attempt exists. Then reply DONE.`;

/** The member as ONE sub-agent definition (C4, C32), plus its own investigator definitions unchanged. */
export function memberDefinition(request, { executionId, attempt, label }, { dropFields = DROP_DEFINITION_FIELDS, baseTools = MEMBER_BASE_TOOLS } = {}) {
  const r = request || {};
  const agentType = agentTypeFor(executionId, attempt);
  const def = {
    description: `${label} (worca step)`,
    prompt: `${r.task?.instructions || ''}${BRIEF_DIVIDER}${r.task?.prompt || ''}`,
    tools: uniq(r.extras?.claude?.toolLists?.allowed || [], grantTexts(r.access) || [], baseTools || []),
    ...(r.model?.id ? { model: r.model.id } : {}),
    ...(r.model?.effort ? { effort: r.model.effort } : {}),
  };
  for (const f of dropFields || []) if (!KEEP_DEFINITION_FIELDS.has(f)) delete def[f];
  return { agentType, definitions: { ...(r.delegation?.agents || {}), [agentType]: def } };
}

/** An access's MCP grants as Claude Code's tool names (`mcp__server__tool`), as its `--allowedTools` carries them. */
const grantTexts = (access) => {
  const mcp = access?.mcp;
  if (!mcp || !Object.hasOwn(mcp, 'grants')) return undefined;
  return Array.isArray(mcp.grants) ? mcp.grants.map((g) => g.text) : mcp.grants;
};
/** The entries of `o` that are set. */
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The host's --model / --effort for one dispatch (C26). `undefined` = omit the flag. */
export function hostFlagsFor({ settings, firstMemberModel, member, inherits = CHILD_INHERITS_PARENT } = {}) {
  const s = settings || {};
  const m = member || {};
  const model = s.hostModel ? s.hostModel : (!m.model && inherits.model ? undefined : (firstMemberModel || undefined));
  const effort = s.hostEffort ? s.hostEffort : (!m.effort && inherits.effort ? undefined : 'low');
  return { model, effort };
}

/** `shared` mode (Task 65; spec §5, 04 §5): the system prompt of every turn of a one-conversation session. Claude Code keeps
 *  a conversation's first system prompt (`--system-prompt-snapshot`), so each member's own system prompt travels in its
 *  user turn, under SHARED_ROLE_HEADING, and this preamble holds for every member. */
export const SHARED_SESSION_PREAMBLE = 'You are working through a worca pipeline in one conversation. Each user message gives you your role for that step and its task. Follow the latest role only.';
export const SHARED_ROLE_HEADING = '## Your role for this step\n\n';

/** The request of one `shared` turn (Task 65): the member's own request — its model, effort, tools and model env
 *  unchanged (04 §5.1) — with its role moved into the user turn and the conversation resumed (none on its first turn).
 *  The host hands the transport `{ shared: true }` beside it: the offline host (mock-session.mjs) then runs the member
 *  itself; the real transport runs it as a plain step. */
export function sharedTurnRequest(member, { hostSessionId } = {}) {
  const t = member?.task || {};
  // The MCP servers are read from the member's config file at the turn, as every spawn reads them.
  const mcp = member?.access?.mcp;
  let access;
  if (mcp) {
    const { servers, ...rest } = mcp;
    void servers;
    const read = mcpServersOf(mcp.configPath);
    const now = read !== undefined ? { ...rest, servers: read } : rest;
    access = { mcp: Object.keys(now).length ? now : undefined };
  }
  return withRequest(member, { task: { instructions: SHARED_SESSION_PREAMBLE, prompt: `${SHARED_ROLE_HEADING}${t.instructions || ''}\n\n${t.prompt || ''}` },
    session: { resume: hostSessionId || undefined }, ...(access ? { access } : {}) });
}

/** The request of one host turn, built from the member's own request (Task 31): the run-level fields (its folder and git
 *  state, MCP config, model env, env and identity, rules, skills, the try guard), the host's contract and dispatch
 *  message, its model and effort, its tool lists, the member as a sub-agent definition, and its turn and spend caps.
 *  The member's other fields (its prompt, tools, limits, billing, where it runs) stay out. The transport runs it with
 *  the definitions in a file and the raw events (runStep's `turn`). */
export function hostTurnRequest(member, { hostSessionId, hostModel, hostEffort, definitions, maxBudgetUsd, hostToolsMode = HOST_TOOLS_MODE,
  mainThreadGuard = null, dispatchText } = {}) {
  const r = member || {};
  const w = r.workspace || {}; const i = r.isolation || {}; const mcp = r.access?.mcp || {}; const c = r.extras?.claude || {};
  const agentOnly = hostToolsMode === 'agent-only';
  // Workflow tests 3b, Task 5 (M5): a Pretend try's host stays one (no user settings, the try guard), and keeps only its own
  // MCP config, its sources and Worca's extra settings. An ordinary host does not take them.
  const pluginsOff = i.userConfig === 'signInOnly' ? true : c.pluginsOff;
  const tryHost = pluginsOff === true || !!i.outwardGuard;
  const allowed = agentOnly ? [...HOST_DISPATCH_TOOLS] : uniq(HOST_DISPATCH_TOOLS, c.toolLists?.allowed || []);
  const offered = agentOnly ? [...HOST_DISPATCH_TOOLS] : undefined;
  // v3 — agent-only: the host's --allowedTools is exactly Agent,Task. buildClaudeArgs unions the MCP grants into that list
  // (claude.mjs), so the grants go; the MCP config stays (the children reach their servers through the host).
  const grants = agentOnly ? undefined : grantTexts(r.access);
  const budget = typeof maxBudgetUsd === 'number' && Number.isFinite(maxBudgetUsd) && maxBudgetUsd > 0 ? maxBudgetUsd : undefined;
  return makeRequest({
    harness: r.harness,
    bin: r.bin,
    task: { instructions: HOST_CONTRACT, prompt: dispatchText },
    workspace: { cwd: w.cwd, git: w.git, dirs: w.dirs, writeDirs: w.writeDirs },
    access: accessFromLegacy({ allowedTools: allowed, tools: offered, mcpConfigPath: mcp.configPath, mcpServerGrants: grants,
      strictMcpConfig: tryHost ? mcp.only : undefined, mcpServers: mcpServersOf(mcp.configPath) }),
    rules: r.rules,
    // The member's gateway connection (harness/connection.mjs) names the member's model: the host keeps it only when it
    // runs that model. Its routing env rides as before.
    model: { id: hostModel || undefined, effort: hostEffort || undefined, env: r.model?.env,
      ...(r.model?.connection && (!hostModel || hostModel === r.model.id) ? { connection: r.model.connection } : {}) },
    session: { resume: hostSessionId || undefined },
    limits: { turns: HOST_MAX_TURNS, spendUsd: budget },
    delegation: { agents: definitions, sharedInstructions: r.delegation?.sharedInstructions },
    context: { skills: r.context?.skills, memoryLoads: r.context?.memoryLoads },
    isolation: { cleanEnv: i.cleanEnv, envAllow: i.envAllow, env: { ...(i.env || {}), CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' }, runAs: i.runAs,
      outwardGuard: i.outwardGuard, userConfig: pluginsOff === true ? 'signInOnly' : undefined, runLoadsUserSettings: i.runLoadsUserSettings },
    observe: { redact: r.observe?.redact, subagentText: true },
    extras: { claude: defined({
      permissionMode: c.permissionMode,
      toolLists: defined({ allowed, offered: offered && [...offered], withheld: c.toolLists?.withheld }),
      mcpjsonProjectDir: c.mcpjsonProjectDir, permissionRules: c.permissionRules,
      pluginsOff: pluginsOff !== undefined && pluginsOff !== true ? pluginsOff : undefined,
      ...(tryHost ? { settingSources: c.settingSources, extraSettings: c.extraSettings } : {}),
      ...(mainThreadGuard ? { mainThreadGuard } : {}),
    }) },
    test: { mock: r.test?.mock, mockWriteTargets: r.test?.mockWriteTargets },
  });
}
