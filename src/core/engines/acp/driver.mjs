// src/core/engines/acp/driver.mjs — one agent turn over the Agent Client Protocol (the harness contract, step 11b):
// start the harness's ACP mode (`gemini --acp`, without its approve-everything mode), `initialize`, open the session
// (`session/new` with the MCP servers, or `session/load` to resume), `session/prompt`, and read `session/update` into
// worca's event vocabulary (engines/events.mjs). The harness asks before each action (`session/request_permission`):
// worca answers from the step's neutral rules and access (harness/permission.mjs), and logs every answer. An abort
// sends `session/cancel` and stops the process.
// Built switched off: Gemini CLI runs on its CLI driver unless the setting `engines.gemini.driver` is `acp`, and no live
// run has checked this one (plans/harness-acp-result.md).
// Kept from the CLI driver (engines/gemini-family.mjs runFamilyProcess): redaction of events, text and errors; the
// harness's session prefix and the foreign-session check; the scrubbed env with the harness's own prefixes, the host
// guard and the outward guard; the host-guard preamble; the turn cap counted in tool calls; one fresh session when the
// stored one is gone, only before any output and never when locked down; the refusal of a writable folder inside
// worca's home. Not kept yet: the admin policy file as a second layer, the agent user's shared scratch folder, the quota
// note, extra folders (`addDirs`, `writableDirs`) and the effort, and removing a `.gemini/settings.json` the CLI driver
// left in the checkout (Gemini would load its MCP servers beside the ones session/new sends).
import { mkdirSync, readFileSync } from 'node:fs';
import { superviseSession, composeSpawnEnv, cleanRunEnv, safeEmit, writableRootsInWorcaHome } from '../spawn.mjs';
import { worcaHome } from '../../projects.mjs';
import { hostGuardEnabled, hostGuardSystemPrompt } from '../../host-guard.mjs';
import { createRedactor } from '../../redact.mjs';
import { createAcpClient, initializeAcp } from './client.mjs';
import { decide } from '../../harness/permission.mjs';
import { legacyFromAccess } from '../../harness/access.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

/** How long the agent has to answer `initialize`: a CLI without an ACP mode never answers. */
export const ACP_INIT_TIMEOUT_MS = 30_000;

/** The --mcp-config servers in ACP's shape: stdio servers with `env` as name/value pairs, url servers as http or sse. */
export function acpMcpServers(servers) {
  const out = [];
  for (const [name, srv] of Object.entries(servers && typeof servers === 'object' ? servers : {})) {
    if (!srv || typeof srv !== 'object') continue;
    if (typeof srv.command === 'string') {
      out.push({ name, command: srv.command, args: Array.isArray(srv.args) ? srv.args.map(String) : [],
        env: Object.entries(srv.env && typeof srv.env === 'object' ? srv.env : {}).map(([n, v]) => ({ name: n, value: String(v) })) });
    } else if (typeof srv.url === 'string') {
      out.push({ type: srv.type === 'sse' ? 'sse' : 'http', name, url: srv.url,
        headers: Object.entries(srv.headers && typeof srv.headers === 'object' ? srv.headers : {}).map(([n, v]) => ({ name: n, value: String(v) })) });
    }
  }
  return out;
}

/** A `session/update` as normalized events, keeping the turn's text in `state`. */
export function acpUpdateEvents(update, state) {
  const u = update && typeof update === 'object' ? update : {};
  switch (u.sessionUpdate) {
    case 'agent_message_chunk': {
      const t = str(u.content?.text);
      if (!t) return [];
      state.text.push(t);
      return [{ type: 'text', text: t, parentId: null, from: 'assistant', blocks: [t] }];
    }
    case 'tool_call':
      return [{ type: 'tool', parentId: null, calls: [{ name: str(u.title) || str(u.kind) || 'tool', input: u.rawInput && typeof u.rawInput === 'object' ? u.rawInput : {}, toolUseId: str(u.toolCallId) }] }];
    case 'tool_call_update': {
      if (u.status !== 'completed' && u.status !== 'failed') return [];
      const text = (Array.isArray(u.content) ? u.content : []).map((c) => str(c?.content?.text)).filter(Boolean).join('\n');
      return [{ type: 'toolResult', parentId: null, meta: null, results: [{ toolUseId: str(u.toolCallId), isError: u.status === 'failed', text, content: text }] }];
    }
    case 'usage': {
      const x = u.usage || {};
      state.usage = { input_tokens: Number(x.input) || 0, output_tokens: Number(x.output) || 0 };
      return [];
    }
    default:
      return [];   // thoughts, plans, mode changes: nothing worca reads yet
  }
}

/**
 * One turn on `spec`'s harness over ACP. `spec`: { name, label, prefix (its session prefix), envPrefixes, args(o) (the
 * ACP-mode argv: model …), env (its own env overlay) }. `opts`: the adapter's options (cwd, systemPrompt, prompt, model,
 * onEvent, signal, bin, resumeSessionId, access, rules, envScrub, envAllowlist, mcpConfigPath, spawnEnv, redactValues,
 * maxTurns, tryGuard, asAgent, execEnv, probe). Resolves `{ text, exitCode }` as the CLI driver does.
 */
export async function runAcpTurn(spec, opts = {}) {
  const { cwd = process.cwd(), systemPrompt = '', prompt = '', model, signal, bin, resumeSessionId, access, rules, envScrub, envAllowlist,
    mcpConfigPath, spawnEnv: runSpawnEnv, redactValues, maxTurns, tryGuard = null, asAgent, execEnv, probe = null, writableDirs,
    initTimeoutMs = ACP_INIT_TIMEOUT_MS } = opts;
  if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  const redactor = Array.isArray(redactValues) && redactValues.length ? createRedactor(redactValues) : null;
  const red = (t) => (redactor ? redactor.text(t) : t);
  const onEvent = (e) => safeEmit(opts.onEvent || (() => {}), redactor ? JSON.parse(red(JSON.stringify(e))) : e);
  const locked = !!legacyFromAccess(access).askLockdown;
  // The harness writes its cwd: none may reach worca's own state, whose path rules a permission answer cannot hold.
  if (!locked && access?.level !== 'read') {
    const inHome = writableRootsInWorcaHome({ cwd, roots: [...(Array.isArray(writableDirs) ? writableDirs : [])] });
    if (inHome.length) throw new Error(`${bin}: refusing to start ${spec.name} — it would be able to write ${inHome.join(', ')}, inside Worca's home (${worcaHome()})`);
  }

  // A stored session of another harness is never resumed here.
  let resume = typeof resumeSessionId === 'string' && resumeSessionId ? resumeSessionId : null;
  if (resume && !resume.startsWith(spec.prefix)) {
    onEvent({ type: 'stderr', stream: 'err', text: `[worca] ${spec.name}: stored session ${JSON.stringify(resume.slice(0, 16))}… belongs to another engine — starting a fresh session` });
    resume = null;
  }

  let servers = {};
  if (mcpConfigPath) {
    try { servers = JSON.parse(readFileSync(mcpConfigPath, 'utf8'))?.mcpServers || {}; } catch (err) { throw new Error(`${bin}: cannot read the MCP config ${mcpConfigPath}: ${err.message}`); }
  }
  const guardOn = hostGuardEnabled() && !execEnv?.remote;
  const sys = guardOn ? [hostGuardSystemPrompt(process.pid), systemPrompt].filter(Boolean).join('\n\n') : String(systemPrompt || '');
  const { env } = composeSpawnEnv({ envScrub, envAllowlist, prefixes: spec.envPrefixes, runEnv: cleanRunEnv(runSpawnEnv),
    overlay: { ...(spec.env || {}), ...(probe?.env || {}) }, hostPid: guardOn ? process.pid : null, ...(tryGuard ? { tryGuard } : {}) });
  mkdirSync(cwd, { recursive: true });

  const state = { text: [], usage: null, sawOutput: false, toolCalls: 0, capped: false };
  let client = null;
  const session = superviseSession({
    file: bin, args: spec.args({ model }), displayBin: bin, cwd, env, asAgent, execEnv, cleanup: () => {}, onEvent,
    onStdoutLine: (line) => { if (!client.receive(line)) onEvent({ type: 'log', text: red(line).slice(0, 500) }); },
    stdoutErrorDetail: () => '', classify: spec.classify || (() => null), redactText: redactor ? red : null,
    spawnError: (err, what) => Object.assign(new Error(`${what}: ${err.message}`), { code: err.code, errorClass: err.code === 'ENOENT' ? 'config' : undefined }),
    onDone: (code) => code, signal,
  });
  let sessionId = null;
  client = createAcpClient({
    send: session.write,
    onNotification: (method, params) => {
      if (method !== 'session/update') return;
      for (const e of acpUpdateEvents(params?.update, state)) { state.sawOutput = true; onEvent(e); }
    },
    onRequest: async (method, params) => {
      if (method !== 'session/request_permission') return undefined;
      const options = Array.isArray(params?.options) ? params.options : [];
      const pick = (kinds) => options.find((o) => kinds.includes(o?.kind))?.optionId;
      state.toolCalls += 1;
      const cap = Number.isInteger(maxTurns) && maxTurns > 0 && state.toolCalls > maxTurns;
      const d = cap ? { allow: false, reason: `the turn cap (${maxTurns} tool calls)` } : decide(rules, access, params?.toolCall);
      if (cap && !state.capped) { state.capped = true; client.notify('session/cancel', { sessionId }); }
      const what = str(params?.toolCall?.title) || str(params?.toolCall?.kind) || 'a tool call';
      onEvent({ type: 'log', text: `[worca] ${spec.name} asked to run ${JSON.stringify(red(what).slice(0, 200))}: ${d.allow ? 'allowed' : 'denied'} (${d.reason})` });
      const optionId = d.allow ? pick(['allow_once', 'allow_always']) : pick(['reject_once', 'reject_always']);
      return optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } };
    },
  });
  // Any exit ends what is still open: an agent that exits cleanly in the middle of a turn (a sign-in problem it only
  // prints) must not leave the prompt waiting forever. After a normal turn nothing is open, so this changes nothing.
  const ended = session.done.then(
    (code) => { client.close(Object.assign(new Error(`${bin} exited (code ${code}) before the turn ended`), { errorClass: 'network' })); return code; },
    (err) => { client.close(err); throw err; });
  ended.catch(() => {});
  const onAbort = () => { if (sessionId) client.notify('session/cancel', { sessionId }); };
  signal?.addEventListener?.('abort', onAbort, { once: true });

  try {
    let timer = null;
    try {
      await Promise.race([initializeAcp(client), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`${bin} did not answer the ACP handshake in ${Math.round(initTimeoutMs / 1000)}s: does this version have --acp?`), { errorClass: 'config' })), initTimeoutMs);
        timer.unref?.();
      })]);
    } finally { clearTimeout(timer); }
    const mcpServers = acpMcpServers(servers);
    const open = async (id) => {
      if (id) { await client.request('session/load', { sessionId: id.slice(spec.prefix.length), cwd, mcpServers }); return id.slice(spec.prefix.length); }
      return str((await client.request('session/new', { cwd, mcpServers }))?.sessionId);
    };
    try { sessionId = await open(resume); } catch (err) {
      // The stored session is gone: one fresh session, only before any output and never for a locked-down chat.
      if (!resume || locked || state.sawOutput) throw err;
      onEvent({ type: 'stderr', stream: 'err', text: `[worca] ${spec.name}: the stored session could not be resumed — starting a fresh session` });
      sessionId = await open(null);
    }
    if (!sessionId) throw new Error(`${bin}: the agent opened no session`);
    onEvent({ type: 'session', sessionId: spec.prefix + sessionId, model: model || null, init: true });
    const text = sys ? `=== SYSTEM ===\n${sys}\n=== END SYSTEM ===\n\n${String(prompt ?? '')}` : String(prompt ?? '');
    const res = await client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    if (state.capped) throw Object.assign(new Error(`${bin}: stopped after ${maxTurns} tool calls (the turn cap)`), { turnCap: true });
    if (res?.stopReason && !['end_turn', 'max_tokens'].includes(res.stopReason)) throw new Error(`${bin}: the turn ended with ${res.stopReason}`);
    const all = red(state.text.join(''));
    onEvent({ type: 'result', text: all, isError: false, ...(state.usage ? { usage: state.usage } : {}) });
    session.end();
    await ended;
    return { text: all, exitCode: 0 };
  } catch (err) {
    session.end();
    await ended.catch(() => {});
    if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    if (err && typeof err.message === 'string') err.message = red(err.message);
    throw err;
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
  }
}
