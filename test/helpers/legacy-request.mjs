// test/helpers/legacy-request.mjs — the runner's old options (the 63 keys runClaude took before the harness contract)
// mapped onto a step request (src/core/harness/request.mjs) and back, for tests that still write or read that shape
// (test/helpers/legacy-runner.mjs, legacy-views.mjs). A test that speaks the old options goes in through
// `requestFromLegacy`; `legacyFromRequest` is the exact inverse, for fake runners and the old-shape views.
import { makeRequest } from '../../src/core/harness/request.mjs';
import { accessFromLegacy, lockdownOf, sandboxOf, mcpServersOf } from '../../src/core/harness/access.mjs';
import { rulesFromClaude, claudeRulesFrom } from '../../src/core/harness/rules.mjs';

/** Every option runClaude reads: the 61 it destructures, `mock` (read off the options by mockEnabled), and
 *  `coldRedispatch`, which only the session host reads (F20: no builder set it, so it never arrived). */
export const LEGACY_OPTION_KEYS = Object.freeze([
  'cwd', 'systemPrompt', 'systemPromptMode', 'prompt', 'allowedTools', 'permissionMode', 'model', 'cliDefault', 'effort', 'onEvent',
  'signal', 'mcpConfigPath', 'mcpServerGrants', 'permissionRules', 'envScrub', 'envAllowlist', 'modelEnv', 'spawnEnv', 'redactValues',
  'disallowedTools', 'workspaceWriteTargets', 'resumeSessionId', 'tools', 'strictMcpConfig', 'tryGuard', 'pluginsOff',
  'runLoadsUserSettings', 'settingSources', 'disableSlashCommands', 'includePartialMessages', 'maxTurns', 'maxBudgetUsd',
  'appendSubagentSystemPrompt', 'addDirs', 'writableDirs', 'sandbox', 'askLockdown', 'images', 'agents', 'forwardSubagentText',
  'agentsViaFile', 'mainThreadGuard', 'rawEvents', 'pluginDirs', 'extraSettings', 'readGuard', 'writeGuard', 'noSessionPersistence',
  'memoryLoadLog', 'argvInlineLimit', 'mcpjsonProjectDir', 'noGit', 'asAgent', 'execEnv', 'engine', 'billTo', 'spawnKind', 'runId',
  'threadId', 'serverAliasSeed', 'bin', 'mock', 'coldRedispatch',
]);
const KNOWN = new Set(LEGACY_OPTION_KEYS);

/** The option keys of `o` that runClaude does not read. */
export const unknownOptionKeys = (o) => Object.keys(o || {}).filter((k) => !KNOWN.has(k));

/** An option no harness reads would be dropped without a word (F17, F20): the way into a request throws on it. */
export function checkOptionKeys(o) {
  const unknown = unknownOptionKeys(o);
  if (unknown.length) throw new TypeError(`requestFromLegacy: unknown option${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => JSON.stringify(k)).join(', ')}`);
}

export { mcpServersOf };

/** The older options back from neutral access: `{askLockdown?, sandbox?, mcpConfigPath?, mcpServerGrants?, strictMcpConfig?}`. */
export function legacyFromAccess(access) {
  if (!access) return {};
  const out = {};
  const askLockdown = lockdownOf(access);
  if (access.level === 'locked' || Object.hasOwn(access, 'lockdownValue')) out.askLockdown = askLockdown;
  const sandbox = sandboxOf(access);
  if (sandbox !== undefined) out.sandbox = sandbox;
  const mcp = access.mcp || {};
  if (Object.hasOwn(mcp, 'configPath')) out.mcpConfigPath = mcp.configPath;
  if (Object.hasOwn(mcp, 'grants')) out.mcpServerGrants = Array.isArray(mcp.grants) ? mcp.grants.map((g) => g.text) : mcp.grants;
  if (Object.hasOwn(mcp, 'only')) out.strictMcpConfig = mcp.only;
  return out;
}

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
/** An object of the given entries without the undefined ones, or undefined when none is left. */
const some = (o) => { const out = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v; return Object.keys(out).length ? out : undefined; };

/**
 * A step request from runClaude's options. Lossless: legacyFromRequest gives the same options back (keys whose value is
 * undefined aside: runClaude reads a missing key and an undefined one the same).
 * @param {object} o
 * @param {{readMcp?:boolean}} [opts]  readMcp: read the MCP config's servers onto the request (default true)
 */
export function requestFromLegacy(o = {}, { readMcp = true } = {}) {
  checkOptionKeys(o);
  const r = rulesFromClaude(o.permissionRules);
  const simpleWriteGuard = isPlain(o.writeGuard) && Object.keys(o.writeGuard).length === 1 && Object.hasOwn(o.writeGuard, 'allowedDirs');
  const readOnly = o.readGuard === undefined ? undefined : (typeof o.readGuard === 'string' ? [o.readGuard] : o.readGuard);
  const writeOnly = o.writeGuard === undefined ? undefined : (simpleWriteGuard ? o.writeGuard.allowedDirs : undefined);
  const toolLists = some({ allowed: o.allowedTools, offered: o.tools, withheld: o.disallowedTools });
  const access = accessFromLegacy({ askLockdown: o.askLockdown, sandbox: o.sandbox, allowedTools: o.allowedTools, tools: o.tools,
    mcpConfigPath: o.mcpConfigPath, mcpServerGrants: o.mcpServerGrants, strictMcpConfig: o.strictMcpConfig,
    mcpServers: readMcp ? mcpServersOf(o.mcpConfigPath) : undefined });
  return makeRequest({
    harness: o.engine,
    bin: o.bin,
    task: some({
      instructions: o.systemPrompt, instructionsMode: o.systemPromptMode, prompt: o.prompt,
      attachments: Array.isArray(o.images) ? o.images.map((path) => ({ kind: 'image', path })) : o.images,
    }),
    workspace: some({
      cwd: o.cwd, git: o.noGit === undefined ? undefined : !o.noGit, dirs: o.addDirs, writeDirs: o.writableDirs,
      fileLimits: some({ readOnly, writeOnly }),
    }),
    access,
    rules: r.rules,
    model: some({ id: o.model, harnessDefault: o.cliDefault, effort: o.effort, env: o.modelEnv }),
    session: some({ resume: o.resumeSessionId, persist: o.noSessionPersistence === undefined ? undefined : !o.noSessionPersistence, cold: o.coldRedispatch }),
    limits: some({ turns: o.maxTurns, spendUsd: o.maxBudgetUsd }),
    delegation: some({ agents: o.agents, sharedInstructions: o.appendSubagentSystemPrompt }),
    context: some({ skills: o.pluginDirs, memoryLoads: o.memoryLoadLog }),
    isolation: some({
      cleanEnv: o.envScrub, envAllow: o.envAllowlist, env: o.spawnEnv, runAs: o.asAgent === true ? 'agent' : o.asAgent, where: o.execEnv,
      outwardGuard: o.tryGuard, userConfig: o.pluginsOff === true ? 'signInOnly' : undefined, runLoadsUserSettings: o.runLoadsUserSettings,
    }),
    observe: some({ onEvent: o.onEvent, redact: o.redactValues, partialText: o.includePartialMessages, subagentText: o.forwardSubagentText }),
    control: some({ signal: o.signal }),
    billing: some({ payer: o.billTo, kind: o.spawnKind, runId: o.runId, threadId: o.threadId }),
    extras: some({
      claude: some({
        permissionMode: o.permissionMode, toolLists, extraSettings: o.extraSettings, disableSlashCommands: o.disableSlashCommands,
        mainThreadGuard: o.mainThreadGuard, mcpjsonProjectDir: o.mcpjsonProjectDir, settingSources: o.settingSources,
        permissionRules: r.claude,
        writeGuard: o.writeGuard !== undefined && !simpleWriteGuard ? o.writeGuard : undefined,
        pluginsOff: o.pluginsOff !== undefined && o.pluginsOff !== true ? o.pluginsOff : undefined,
      }),
      opencode: some({ serverAliasSeed: o.serverAliasSeed }),
    }),
    test: some({ mock: o.mock, mockWriteTargets: o.workspaceWriteTargets, argvInlineLimit: o.argvInlineLimit }),
  });
}

/** runClaude's options back from a request: the exact inverse of requestFromLegacy (no defaults applied). */
export function legacyFromRequest(request = {}) {
  const t = request.task || {}; const w = request.workspace || {}; const fl = w.fileLimits || {}; const m = request.model || {};
  const s = request.session || {}; const l = request.limits || {}; const d = request.delegation || {}; const cx = request.context || {};
  const i = request.isolation || {}; const ob = request.observe || {}; const b = request.billing || {}; const ts = request.test || {};
  const c = request.extras?.claude || {}; const tl = c.toolLists || {};
  const out = {
    engine: request.harness,
    bin: request.bin,
    systemPrompt: t.instructions, systemPromptMode: t.instructionsMode, prompt: t.prompt,
    images: Array.isArray(t.attachments) ? t.attachments.map((a) => a.path) : t.attachments,
    cwd: w.cwd, noGit: w.git === undefined ? undefined : !w.git, addDirs: w.dirs, writableDirs: w.writeDirs,
    readGuard: Array.isArray(fl.readOnly) && fl.readOnly.length === 1 && typeof fl.readOnly[0] === 'string' ? fl.readOnly[0] : fl.readOnly,
    writeGuard: c.writeGuard !== undefined ? c.writeGuard : fl.writeOnly !== undefined ? { allowedDirs: fl.writeOnly } : undefined,
    ...legacyFromAccess(request.access),
    allowedTools: tl.allowed, tools: tl.offered ?? (noBuiltins(request.access) ? [] : undefined), disallowedTools: tl.withheld,
    permissionRules: claudeRulesFrom(request.rules, c.permissionRules),
    model: m.id, cliDefault: m.harnessDefault, effort: m.effort, modelEnv: m.env,
    resumeSessionId: s.resume, noSessionPersistence: s.persist === undefined ? undefined : !s.persist, coldRedispatch: s.cold,
    maxTurns: l.turns, maxBudgetUsd: l.spendUsd,
    agents: d.agents, appendSubagentSystemPrompt: d.sharedInstructions,
    pluginDirs: cx.skills, memoryLoadLog: cx.memoryLoads,
    envScrub: i.cleanEnv, envAllowlist: i.envAllow, spawnEnv: i.env, asAgent: i.runAs === 'agent' ? true : i.runAs, execEnv: i.where,
    tryGuard: i.outwardGuard, pluginsOff: i.userConfig === 'signInOnly' ? true : c.pluginsOff, runLoadsUserSettings: i.runLoadsUserSettings,
    onEvent: ob.onEvent, redactValues: ob.redact, includePartialMessages: ob.partialText, forwardSubagentText: ob.subagentText,
    signal: request.control?.signal,
    billTo: b.payer, spawnKind: b.kind, runId: b.runId, threadId: b.threadId,
    permissionMode: c.permissionMode, extraSettings: c.extraSettings, disableSlashCommands: c.disableSlashCommands,
    mainThreadGuard: c.mainThreadGuard, mcpjsonProjectDir: c.mcpjsonProjectDir, settingSources: c.settingSources,
    serverAliasSeed: request.extras?.opencode?.serverAliasSeed,
    mock: ts.mock, workspaceWriteTargets: ts.mockWriteTargets, argvInlineLimit: ts.argvInlineLimit,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Whether an access says no built-in tool of any kind (every switch off): Claude Code's `--tools ""`. */
const noBuiltins = (a) => !!a && ['shell', 'search', 'web', 'subagents', 'skills'].every((k) => a[k] === false);
