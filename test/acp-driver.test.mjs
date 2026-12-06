// test/acp-driver.test.mjs — one Gemini CLI turn over ACP (src/core/engines/acp/driver.mjs) against a fake ACP agent,
// with worca answering each permission request from the neutral rules (src/core/harness/permission.mjs). The harness
// contract, step 11b. Simulated only: no Gemini CLI runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAcpTurn, acpMcpServers } from '../src/core/engines/acp/driver.mjs';
import { GEMINI_ACP_SPEC, runGeminiProcess } from '../src/core/engines/gemini.mjs';
import { geminiPlan } from '../src/core/engines/gemini-plan.mjs';
import { decide, commandParts, globTest } from '../src/core/harness/permission.mjs';
import { rulesFromClaude } from '../src/core/harness/rules.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { fakeAcpAgent } from './helpers/fake-acp-agent.mjs';
import { useTempHome } from './helpers/temp-home.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake agent is a POSIX shell script' } : {};
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'worca-acpd-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
useTempHome(after);   // the driver refuses a writable folder inside worca's home: it reads WORCA_HOME

const RULES = rulesFromClaude({ deny: ['Bash(git push:*)', 'Edit(/etc/**)', 'WebFetch(domain:evil.example)', 'mcp__github__delete_repo'] }).rules;
const WRITE = { level: 'write' };
const turn = async (scenario, o = {}) => {
  const fake = fakeAcpAgent(tmp(), scenario);
  const events = [];
  let out; let error = null;
  try {
    out = await runAcpTurn(GEMINI_ACP_SPEC, { cwd: tmp(), prompt: 'do it', systemPrompt: 'SYS', model: 'gemini-2.5-pro', bin: fake.bin, rules: RULES, access: WRITE,
      onEvent: (e) => events.push(e), ...o });
  } catch (err) { error = err; }
  return { out, error, events, records: fake.records() };
};
const sent = (records, method) => records.filter((r) => r.method === method);
const permissionAnswers = (records) => records.filter((r) => r.result?.outcome).map((r) => r.result.outcome.optionId);

test('permission: a ./ rule is the project folder\'s, // is absolute, and a glob with no slash is a file name at any depth', () => {
  const read = (rules, file_path, cwd = '/w/proj') => decide(rules, WRITE, { kind: 'read', rawInput: { file_path } }, { cwd }).allow;
  const rule = (glob) => [{ deny: 'path', op: 'read', glob, origin: 'set', text: `Read(${glob})` }];
  assert.equal(read(rule('./.env'), '/w/proj/.env'), false, './ joins the project folder');
  assert.equal(read(rule('./.env'), '.env'), false, 'a relative path is read against the folder too');
  assert.equal(read(rule('./.env'), '/w/other/.env'), true, 'another folder\'s file is not the project\'s');
  assert.equal(read(rule('//etc/passwd'), '/etc/passwd'), false, '// is an absolute path');
  for (const g of ['.env*', '*.pem', 'id_*']) {
    for (const f of ['/w/proj/.env.local', '/w/proj/sub/dir/.env.local', '/w/proj/a.pem', '/w/proj/x/id_rsa']) {
      if (new RegExp(`^${g.replace(/\./g, '\\.').replace('*', '.*')}$`).test(f.split('/').pop())) assert.equal(read(rule(g), f), false, `${g} ${f}`);
    }
  }
  assert.equal(read(rule('.env*'), '/w/proj/README.md'), true, 'a file the glob does not name is allowed');
});

test('permission: commands by prefix (each part of a chain), paths by glob, web by domain, MCP by server and tool, access levels', () => {
  assert.deepEqual(commandParts('cd x && git push origin; ls'), [['cd', 'x'], ['git', 'push', 'origin'], ['ls']]);
  assert.ok(globTest('/etc/**')('/etc/passwd'));
  assert.equal(decide(RULES, WRITE, { kind: 'execute', rawInput: { command: 'cd x && git push origin main' } }).allow, false);
  assert.equal(decide(RULES, WRITE, { kind: 'execute', rawInput: { command: 'git status' } }).allow, true);
  assert.equal(decide(RULES, WRITE, { kind: 'edit', rawInput: { file_path: '/etc/hosts' } }).allow, false);
  assert.equal(decide(RULES, WRITE, { kind: 'read', rawInput: { file_path: '/etc/hosts' } }).allow, true, 'an Edit rule does not stop a read');
  assert.equal(decide(RULES, WRITE, { kind: 'fetch', rawInput: { url: 'https://api.evil.example/x' } }).allow, false);
  assert.equal(decide(RULES, WRITE, { kind: 'other', title: 'delete_repo (github MCP Server)' }).allow, false);
  assert.equal(decide(RULES, WRITE, { kind: 'other', title: 'mcp__github__list_issues' }).allow, true);
  assert.equal(decide([], { level: 'read' }, { kind: 'edit', rawInput: { file_path: '/w/a' } }).allow, false);
  assert.equal(decide([], { level: 'read' }, { kind: 'execute', rawInput: { command: 'ls' } }).allow, false);
  assert.equal(decide([], { level: 'locked' }, { kind: 'read', rawInput: { file_path: '/w/a' } }).allow, false);
  assert.equal(decide([], { level: 'locked' }, { kind: 'other', title: 'mcp__worca__read_file' }).allow, true);
});

test('a turn: initialize, session/new with the MCP servers, the prompt with the instructions, text and tools as events, a result', POSIX, async () => {
  const mcpDir = tmp(); const mcpConfigPath = join(mcpDir, 'mcp.json');
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { github: { command: 'gh-mcp', args: ['--stdio'], env: { T: 'v' } }, web: { type: 'http', url: 'https://mcp.example' } } }));
  const r = await turn({ steps: [{ say: 'Looking. ' }, { tool: { id: 't1', title: 'git status', kind: 'execute', rawInput: { command: 'git status' } } }, { say: 'Done.' }],
    sessionId: 'abc' }, { mcpConfigPath });
  assert.equal(r.error, null, r.error?.message);
  assert.equal(r.out.text, 'Looking. Done.');
  assert.deepEqual(r.records[0].argv, ['--acp', '--model', 'gemini-2.5-pro'], 'ACP mode, never the approve-everything mode');
  assert.equal(r.records[0].env.GEMINI_CLI_TRUST_WORKSPACE, 'true');
  assert.deepEqual(sent(r.records, 'session/new')[0].params.mcpServers, acpMcpServers({ github: { command: 'gh-mcp', args: ['--stdio'], env: { T: 'v' } }, web: { type: 'http', url: 'https://mcp.example' } }));
  assert.match(sent(r.records, 'session/prompt')[0].params.prompt[0].text, /^=== SYSTEM ===\n[\s\S]*\bSYS\n=== END SYSTEM ===\n\ndo it$/);
  assert.deepEqual(r.events.find((e) => e.type === 'session'), { type: 'session', sessionId: 'gemini:abc', model: 'gemini-2.5-pro', init: true });
  assert.equal(r.events.find((e) => e.type === 'tool').calls[0].toolUseId, 't1');
  assert.equal(r.events.find((e) => e.type === 'toolResult').results[0].isError, false);
  assert.equal(r.events.at(-1).type, 'result');
  assert.deepEqual(permissionAnswers(r.records), ['allow']);
});

test('a denied action: worca rejects it, logs the rule, and the turn goes on', POSIX, async () => {
  const r = await turn({ steps: [{ tool: { id: 't1', title: 'git push', kind: 'execute', rawInput: { command: 'git push origin main' } } }, { say: 'Could not push.' }] });
  assert.equal(r.error, null);
  assert.deepEqual(permissionAnswers(r.records), ['reject']);
  assert.ok(r.events.some((e) => e.type === 'log' && /denied \(denied by Bash\(git push:\*\)\)/.test(e.text)));
  assert.equal(r.events.find((e) => e.type === 'toolResult').results[0].isError, true);
});

test('resume loads the stored session; a gone one starts fresh before any output; another harness\'s session is never loaded', POSIX, async () => {
  const ok = await turn({ steps: [{ say: 'hi' }] }, { resumeSessionId: 'gemini:old-1' });
  assert.equal(sent(ok.records, 'session/load')[0].params.sessionId, 'old-1');
  assert.equal(sent(ok.records, 'session/new').length, 0);
  const gone = await turn({ loadFails: true, sessionId: 'new-2', steps: [{ say: 'hi' }] }, { resumeSessionId: 'gemini:old-1' });
  assert.equal(gone.error, null);
  assert.equal(gone.events.find((e) => e.type === 'session').sessionId, 'gemini:new-2');
  const locked = await turn({ loadFails: true }, { resumeSessionId: 'gemini:old-1', access: { level: 'locked' } });
  assert.match(String(locked.error?.message), /session not found/, 'a locked-down chat never starts over');
  const foreign = await turn({ steps: [{ say: 'hi' }] }, { resumeSessionId: 'codex:t-1' });
  assert.equal(sent(foreign.records, 'session/load').length, 0);
  assert.ok(foreign.events.some((e) => e.type === 'stderr' && /belongs to another engine/.test(e.text)));
});

test('an abort cancels the session and rejects as an abort; a crash rejects with the exit', POSIX, async () => {
  const ctrl = new AbortController();
  const p = turn({ holdMs: 5000, steps: [{ say: 'working' }] }, { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 400);
  const r = await p;
  assert.equal(r.error?.name, 'AbortError');
  const crash = await turn({ crash: true, steps: [{ say: 'x' }] });
  assert.match(String(crash.error?.message), /exited with code 3/);
});

test('an agent that exits cleanly mid-turn ends the turn with an error; one that never answers the handshake times out', POSIX, async () => {
  const clean = await turn({ exitClean: true, steps: [{ say: 'x' }] });
  assert.match(String(clean.error?.message), /exited \(code 0\) before the turn ended/);
  const silent = await turn({ silent: true }, { initTimeoutMs: 300 });
  assert.equal(silent.error?.errorClass, 'config');
  assert.match(silent.error.message, /did not answer the ACP handshake/);
});

test('the turn cap: past it every ask is denied, the turn is cancelled and fails as capped', POSIX, async () => {
  const steps = [1, 2, 3].map((n) => ({ tool: { id: `t${n}`, title: 'ls', kind: 'execute', rawInput: { command: 'ls' } } }));
  const r = await turn({ steps }, { maxTurns: 2 });
  assert.deepEqual(permissionAnswers(r.records), ['allow', 'allow', 'reject']);
  assert.equal(r.error?.turnCap, true);
});

test('the setting picks the driver; a chat stays on the CLI driver; the plan answers worca under ACP', POSIX, async (t) => {
  const prev = { HOME: process.env.HOME, WORCA_HOME: process.env.WORCA_HOME, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
  const home = tmp();
  process.env.HOME = home; process.env.WORCA_HOME = tmp(); process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  t.after(() => { for (const [k, v] of [['HOME', prev.HOME], ['WORCA_HOME', prev.WORCA_HOME], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  mkdirSync(join(home, '.worca-cc'), { recursive: true });
  writeFileSync(join(home, '.worca-cc', 'settings.json'), JSON.stringify({ engines: { gemini: { driver: 'acp' } } }));
  const fake = fakeAcpAgent(tmp(), { steps: [{ say: 'over ACP' }] });
  const res = await runGeminiProcess({ cwd: tmp(), prompt: 'p', bin: fake.bin, access: WRITE, rules: [] });
  assert.equal(res.text, 'over ACP');
  assert.equal(fake.records()[0].argv[0], '--acp');
  const request = makeRequest({ harness: 'gemini', access: { level: 'read' }, rules: RULES });
  const acp = geminiPlan(request, { driver: 'acp' });
  const cli = geminiPlan(request, {});
  const answer = (plan, field) => plan.find((a) => a.field === field)?.answer;
  assert.equal(answer(acp, 'access.level'), 'worca');
  assert.equal(answer(cli, 'access.level'), 'refused');
});
