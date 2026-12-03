// test/helpers/harness-fakes.mjs — one place for the snapshot tests (test/harness-snapshot-*.test.mjs) to make each
// harness's fake CLI and read back what it was handed, plus the env every snapshot case runs under.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worcaHome } from '../../src/core/projects.mjs';
import { agentHome } from '../../src/core/engines/spawn.mjs';
import { keepListNames } from '../../src/core/mcp/keep-list.mjs';
import { fakeCodex } from './fake-codex.mjs';
import { fakeCopilot } from './fake-copilot.mjs';
import { fakeCursor } from './fake-cursor.mjs';
import { fakeGemini, fakeQwen } from './fake-gemini-family.mjs';
import { fakeGoose } from './fake-goose.mjs';
import { fakeOpencode } from './fake-opencode.mjs';
import { REPO, ARGV_DIR, OPTION_DIR, scrubber, envDelta, assertFixture, plainOptions } from './spawn-snapshot.mjs';

/** The JSONL a successful Copilot turn prints (the fake replays it). */
function copilotFixture(dir) {
  const file = join(dir, 'copilot-ok.jsonl');
  writeFileSync(file, [
    { type: 'assistant.message', data: { content: 'ok', messageId: 'm1' } },
    { type: 'result', data: { exitCode: 0 } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

/**
 * Per harness: its fake CLI, a model it runs, a stored session id it resumes, and how its record reads as
 * `{args, stdin, cwd, env, files}` (null when the fake was never spawned).
 */
export const HARNESS_FAKES = Object.freeze({
  codex: { make: (d) => fakeCodex(d, 'ok'), model: 'gpt-5.5', resume: 'codex:00000000-0000-4000-8000-0000000000aa',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: { 'CODEX_HOME/rules/worca.rules': r.rules } }; } },
  copilot: { make: (d) => fakeCopilot(d, { fixture: copilotFixture(d) }), model: 'copilot/gpt-5.5', resume: 'copilot:00000000-0000-4000-8000-0000000000cc',
    read: (f) => { let r; try { r = f.record(); } catch { return null; } return { args: r.argv, stdin: r.stdin, cwd: r.cwd, env: r.envAll, files: { agent: r.agentFile, investigator: r.investigator, mcp: r.mcp } }; } },
  cursor: { make: (d) => fakeCursor(d, 'ok'), model: 'gpt-5', resume: 'cursor:00000000-0000-4000-8000-0000000000ca',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: null, cwd: r.cwd, env: r.env, files: { '.cursor/cli.json': r.cli, '.cursor/mcp.json': r.mcp } }; } },
  gemini: { make: (d) => fakeGemini(d, 'ok'), model: 'gemini-2.5-pro', resume: 'gemini:00000000-0000-4000-8000-0000000000e1',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: { '.gemini/settings.json': r.gemini, policy: r.policy } }; } },
  goose: { make: (d) => fakeGoose(d, 'ok'), model: 'openai/gpt-5.4', resume: 'goose:worca-00000000',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: { wrappers: r.wrappers } }; } },
  opencode: { make: (d) => fakeOpencode(d, 'ok'), model: 'anthropic/claude-sonnet-4-5', resume: 'opencode:ses_0000000000000000000000000a',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: {} }; } },
  qwen: { make: (d) => fakeQwen(d, 'ok'), model: 'qwen3-coder', resume: 'qwen:00000000-0000-4000-8000-0000000000f1',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: { '.qwen/settings.json': r.gemini, system: r.system } }; } },
});

/** HOME is fixed: rules under `~` are written out from it (Gemini CLI's policy spells it as a case-insensitive
 *  pattern), and the user's own CLI config there (copilot's MCP servers …) must not reach a fixture. */
export const FIXED_HOME = '/home/worca-snapshot';
/** The SSH agent socket is fixed too: a chat hands it to its MCP server, by value (Goose) or by name (Codex, Gemini
 *  CLI, Qwen Code), and the host's own is another path per login and missing in CI. */
export const FIXED_SSH_AUTH_SOCK = '/run/worca-snapshot/agent.sock';
/** The names a scrubbed spawn passes on (src/core/mcp/keep-list.mjs, and a chat's SSH_AUTH_SOCK), in the one order
 *  every case has them: Codex names the variables it passes in the order its env lists them. HOME comes after them. */
const PASSED_ON = ['USER', 'PATH', 'LOGNAME', 'SSH_AUTH_SOCK', 'SHELL', 'TMPDIR'];

/**
 * The env every case runs under: everything that steers the runner or an adapter cleared, HOME fixed; restored after
 * each case. Returns `cleanEnv(over)`.
 *
 * The names a spawn passes on are the same on every machine: PASSED_ON are always set, in that order (a missing one
 * gets a stand-in), and every other keep-list name the host happens to have (TERM, LANG, LC_*, a proxy …) is cleared.
 * PWD is the test's own folder, so a fake CLI's PWD is pinned only where it runs somewhere else.
 */
export function snapshotEnv(afterEach) {
  const hostTmp = tmpdir();
  const keys = [
    ...PASSED_ON, ...keepListNames().filter((k) => !PASSED_ON.includes(k) && k !== 'HOME'), 'PWD',
    'HOME', 'USERPROFILE', 'WORCA_MOCK', 'ORCH_MOCK', 'WORCA_HOST_GUARD', 'WORCA_AGENT_USER', 'WORCA_TEST_CONCURRENCY', 'WORCA_SKIP_CLI_CHECK',
    'WORCA_OPENCODE_ALLOW_DEFAULT_MODEL', 'WORCA_SUBAGENT_HOOKS', 'WORCA_EFFORT_FLAG', 'WORCA_DEBUG_SPAWN',
    ...Object.keys(process.env).filter((k) => /^(ANTHROPIC_|CLAUDE_|CODEX_|OPENAI_|COPILOT_|CURSOR_|GEMINI_|GOOGLE_|QWEN_|GOOSE_|OPENCODE_)/.test(k)),
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  afterEach(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  return (over = {}) => {
    for (const k of keys) delete process.env[k];
    const user = saved.USER || saved.LOGNAME || 'worca';
    // Set in PASSED_ON's order: a name set again goes to the end of the env, so this is the order a spawn sees.
    const passed = { USER: user, PATH: saved.PATH, LOGNAME: saved.LOGNAME || user, SSH_AUTH_SOCK: FIXED_SSH_AUTH_SOCK, SHELL: saved.SHELL || '/bin/sh', TMPDIR: saved.TMPDIR || hostTmp };
    Object.assign(process.env, Object.fromEntries(PASSED_ON.map((k) => [k, passed[k]])), { HOME: FIXED_HOME, USERPROFILE: FIXED_HOME, PWD: process.cwd() }, over);
  };
}

/** A fresh, empty folder for one case's fake CLI. */
export function caseDir(base, name) {
  const dir = join(base, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A scrubber for one case: each [path, placeholder] in both its given and its real form (/private/var/… on macOS),
 * plus the places every case shares (node, worca's home, the agent home, the repo, tmp, this pid), and the managed
 * CODEX_HOME's hash (named after the user's own codex home: another machine, another name).
 *
 * The temp folder is replaced only where one of worca's own temp folders follows (`<TMP>/worca-…`), never on its own:
 * where it is `/tmp` (Linux, CI) the bare path is also the tail of `<WORCA_HOME>/tmp/…` and of the `.worca-cc/tmp/**`
 * rules, which must stay as they are.
 */
export function caseScrubber(pairs) {
  const both = ([path, name]) => { let real = path; try { real = realpathSync(path); } catch { /* not on disk */ } return [[path, name], [real, name]]; };
  const s = scrubber([
    ...pairs.filter(([p]) => typeof p === 'string' && p.startsWith('/')).flatMap(both),
    ...pairs.filter(([p]) => !(typeof p === 'string' && p.startsWith('/'))),
    [process.execPath, '<NODE>'], ...both([worcaHome(), '<WORCA_HOME>']), ...both([agentHome(), '<AGENT_HOME>']),
    ...both([tmpdir(), '']).map(([dir]) => [join(dir, 'worca-'), '<TMP>/worca-']), [REPO, '<REPO>'], [`PID ${process.pid}`, 'PID <PID>'],
  ]);
  return (v) => s(v).replace(/(engines\/codex\/homes\/)[0-9a-f]{12}/g, '$1<HASH>')
    // Per-call names: a helper's MCP config (`mcp-night-<pid>-<time>.json`), a mkdtemp folder, an agent generation's folder.
    .replace(/(mcp-[a-z]+)-\d+-[0-9a-z]+\.json/g, '$1-<ID>.json')
    .replace(/(<TMP>\/worca-[a-z-]+-)[A-Za-z0-9]{6}(?![A-Za-z0-9])/g, '$1<RAND>')
    .replace(/(tmp\/agent-gen\/)[0-9a-f]{8}/g, '$1<GEN>')
    // OpenCode names a chat's agent and its MCP server alias per spawn (opencode.mjs): random, or keyed per process.
    .replace(/worca-chat-[0-9a-z]{12}/g, 'worca-chat-<ID>').replace(/(?<![A-Za-z0-9])worca[0-9a-f]{8}(?![0-9a-f])/g, 'worca<ALIAS>');
}

/**
 * Pin one case: the CLI side under argv-snapshots/<harness>/<case>.json, the caller options, the step request and the
 * adapter options under option-snapshots/{caller,request,adapter}/<harness>-<case>.json.
 */
export function assertCase({ harness, name, rec, tap, scrub, leaks = [] }) {
  const cli = {
    args: rec.args.map(scrub), stdin: rec.stdin == null ? null : scrub(rec.stdin), cwd: rec.cwd == null ? null : scrub(rec.cwd),
    files: Object.fromEntries(Object.entries(rec.files).map(([k, v]) => [k, v == null ? null : typeof v === 'string' ? scrub(v) : plainOptions(v, scrub)])),
    envAdded: envDelta(rec.env, scrub),
  };
  const all = [...leaks, `PID ${process.pid}`];
  assertFixture(join(ARGV_DIR, harness, `${name}.json`), cli, all);
  assertFixture(join(OPTION_DIR, 'caller', `${harness}-${name}.json`), tap.caller.map((o) => plainOptions(o, scrub)), all, { kind: 'caller' });
  assertFixture(join(OPTION_DIR, 'request', `${harness}-${name}.json`), tap.requests.map((r) => plainOptions(r, scrub)), all, { kind: 'caller' });
  // The adapter's options change shape as each adapter moves onto the request: they regenerate with the caller side.
  assertFixture(join(OPTION_DIR, 'adapter', `${harness}-${name}.json`), tap.adapter.map((a) => ({ engine: a.engine, opts: plainOptions(a.opts, scrub) })), all, { kind: 'caller' });
}
