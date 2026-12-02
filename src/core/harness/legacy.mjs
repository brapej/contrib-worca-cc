// src/core/harness/legacy.mjs — SCAFFOLDING for the harness contract (removed in its last step): the 62 options
// `runClaude` takes today, mapped onto a step request (harness/request.mjs) and back. Every caller still speaks the
// old options until it builds requests itself, and every adapter still reads them until it reads the request: the
// runner converts in (`requestFromLegacy`) and out (`adapterOptions`), so what each adapter gets stays exactly what it
// got before (test/fixtures/option-snapshots/adapter). `legacyFromRequest` is the exact inverse of the way in, for
// test runners injected in place of the runner.
import { readFileSync } from 'node:fs';
import { makeRequest } from './request.mjs';
import { accessFromLegacy, legacyFromAccess } from './access.mjs';
import { rulesFromClaude, claudeRulesFrom } from './rules.mjs';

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

const warnedKeys = new Set();
/**
 * An option no harness reads was dropped without a word (F17, F20). Every way into a request names one: once as a
 * warning, or it throws with WORCA_STRICT_OPTIONS set (tools/test.mjs sets it for the suite).
 */
export function checkOptionKeys(o) {
  const unknown = unknownOptionKeys(o);
  if (!unknown.length) return;
  const strict = ['1', 'true', 'yes'].includes(String(process.env.WORCA_STRICT_OPTIONS ?? '').trim().toLowerCase());
  if (strict) throw new TypeError(`runClaude: unknown option${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => JSON.stringify(k)).join(', ')}`);
  for (const k of unknown) {
    if (warnedKeys.has(k)) continue;
    warnedKeys.add(k);
    console.warn(`[worca] runClaude: unknown option ${JSON.stringify(k)} is ignored`);
  }
}

/** The keys the adapter's `run` gets, in the order runClaude handed them (every key, set or not). */
export const ADAPTER_OPTION_KEYS = Object.freeze(LEGACY_OPTION_KEYS.filter((k) => !['engine', 'mock', 'workspaceWriteTargets', 'mcpjsonProjectDir', 'coldRedispatch'].includes(k)));

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
/** An object of the given entries without the undefined ones, or undefined when none is left. */
const some = (o) => { const out = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v; return Object.keys(out).length ? out : undefined; };

/** The servers of an MCP config file, read once; undefined when there is none or it cannot be read (the adapter says why). */
export function mcpServersOf(path) {
  if (typeof path !== 'string' || !path) return undefined;
  try {
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    const servers = doc && isPlain(doc.mcpServers) ? doc.mcpServers : null;
    return servers ? Object.entries(servers).map(([name, def]) => ({ name, def })) : undefined;
  } catch { return undefined; }
}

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
        mainThreadGuard: o.mainThreadGuard, mcpjsonProjectDir: o.mcpjsonProjectDir, settingSources: o.settingSources, rawEvents: o.rawEvents,
        agentsViaFile: o.agentsViaFile, permissionRules: r.claude,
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
    mainThreadGuard: c.mainThreadGuard, mcpjsonProjectDir: c.mcpjsonProjectDir, settingSources: c.settingSources, rawEvents: c.rawEvents,
    agentsViaFile: c.agentsViaFile, serverAliasSeed: request.extras?.opencode?.serverAliasSeed,
    mock: ts.mock, workspaceWriteTargets: ts.mockWriteTargets, argvInlineLimit: ts.argvInlineLimit,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

const noop = () => {};

/** Whether an access says no built-in tool of any kind (every switch off): Claude Code's `--tools ""`. */
const noBuiltins = (a) => !!a && ['shell', 'search', 'web', 'subagents', 'skills'].every((k) => a[k] === false);

/**
 * What the adapter's `run` gets for a request: the keys it reads (`reads`, its registry entry's; every key of
 * ADAPTER_OPTION_KEYS for Claude Code), undefined ones included, runClaude's defaults applied, the Claude default
 * binary only for Claude Code or a caller's own `bin`, and `extraSettings` as the run's preparation left it.
 * @param {object} request
 * @param {{adapterName:string, defaultBin:string, extraSettings?:object}} o  `extraSettings`: the prepared settings
 *   (the Claude adapter's `.mcp.json` approvals); absent: the request's own
 */
export function adapterOptions(request, { adapterName, defaultBin, extraSettings, reads = ADAPTER_OPTION_KEYS } = {}) {
  const L = legacyFromRequest(request);
  const withDefaults = {
    ...L,
    cwd: L.cwd ?? process.cwd(), systemPrompt: L.systemPrompt ?? '', prompt: L.prompt ?? '', permissionMode: L.permissionMode ?? 'acceptEdits',
    onEvent: L.onEvent ?? noop, noGit: L.noGit ?? false,
    // A non-Claude harness has its own default binary: only a caller's explicit `bin` reaches it (the Claude default must not).
    bin: adapterName === 'claude' || L.bin ? (L.bin ?? defaultBin) : undefined,
    extraSettings: extraSettings !== undefined ? extraSettings : L.extraSettings,
    // worca's own deny rules (harness/rules.mjs), for the adapters that read them instead of Claude Code's list.
    rules: request.rules,
    // What the agent may do (harness/access.mjs), for the adapters that read it instead of `sandbox` + `askLockdown`.
    access: request.access,
  };
  // `connected` is no field of the request: runStep sets it once the adapter connected the model (harness/connection.mjs).
  return Object.fromEntries(reads.filter((k) => k !== 'connected').map((k) => [k, withDefaults[k]]));
}

/** What the offline mock engine's `run` gets: the eight fields it reads, runClaude's defaults applied. */
export function mockOptions(request) {
  const L = legacyFromRequest(request);
  return { cwd: L.cwd ?? process.cwd(), systemPrompt: L.systemPrompt ?? '', prompt: L.prompt ?? '', onEvent: L.onEvent ?? noop,
    signal: L.signal, resumeSessionId: L.resumeSessionId, workspaceWriteTargets: L.workspaceWriteTargets, permissionMode: L.permissionMode ?? 'acceptEdits' };
}
