// test/harness-plan-pins.test.mjs — every harness's plan answers (engines/<name>-plan.mjs through harness/plan.mjs
// checkPlan) for a fixed set of step requests, and the run-start gate's lines and refusals (run-harness.mjs
// _engineGate) for each harness, pinned: the capability flags (engines/capabilities.mjs) went with no plan answer or
// run-log line changing, and any later change to either shows here.
//
// Fixtures: test/fixtures/plan-snapshots/plans/<harness>.json and test/fixtures/plan-snapshots/gate/<harness>.json.
// Regenerate after a DELIBERATE change (review the diff): UPDATE_PLAN_SNAPSHOTS=1 node tools/test.mjs <this file>
import { test, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempHome } from './helpers/temp-home.mjs';
import { listEngines, getEngine } from '../src/core/engines/index.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { checkPlan } from '../src/core/harness/plan.mjs';
import { harnessGaps } from '../src/core/harness/gaps.mjs';
import { ruleFromClaude } from '../src/core/harness/rules.mjs';
import { grantFromClaude } from '../src/core/harness/access.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';

useTempHome(after);

const DIR = fileURLToPath(new URL('./fixtures/plan-snapshots/', import.meta.url));
const updating = process.env.UPDATE_PLAN_SNAPSHOTS === '1';
function assertPinned(file, actual) {
  const text = `${JSON.stringify(actual, null, 2)}\n`;
  if (updating) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text, 'utf8'); return; }
  assert.ok(existsSync(file), `${file}: no pin yet; regenerate with UPDATE_PLAN_SNAPSHOTS=1`);
  assert.equal(text, readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), `${file} changed. If deliberate, review the diff and regenerate with UPDATE_PLAN_SNAPSHOTS=1.`);
}

const HARNESSES = listEngines().map((e) => e.name).filter((n) => n !== 'mock').sort();
const OTHERS = HARNESSES.filter((n) => n !== 'claude');

const RULE_TEXTS = ['Bash', 'Bash(curl:*)', 'Bash(git push:*)', 'Read(.env*)', 'Read', 'Edit(/etc/**)', 'Write(/etc/**)',
  'WebFetch', 'WebSearch', 'WebFetch(domain:example.com)', 'mcp__files', 'mcp__files__write_file'];
/** MCP servers as a request carries them (harness/access.mjs mcpServersOf): a stdio one, a url one, a bad name, an empty one. */
const SERVERS = [
  { name: 'files', def: { command: 'node', args: ['files.mjs'] } },
  { name: 'web', def: { type: 'sse', url: 'https://mcp.example.com/sse' } },
  { name: 'bad.name', def: { command: 'node' } },
  { name: 'empty', def: {} },
];

/** One request per field (both values of each access switch), then the rule and MCP sets and a request with most set. */
const CASES = {
  'bin': { bin: '/opt/cli' },
  'task.instructions': { task: { instructions: 'S' } },
  'task.instructionsMode': { task: { instructions: 'S', instructionsMode: 'replace' } },
  'task.prompt': { task: { prompt: 'P' } },
  'task.attachments': { task: { attachments: [{ kind: 'image', path: '/i.png' }] } },
  'workspace.cwd': { workspace: { cwd: '/w' } },
  'workspace.git': { workspace: { git: false } },
  'workspace.dirs': { workspace: { dirs: ['/d'] } },
  'workspace.writeDirs': { workspace: { writeDirs: ['/o'] } },
  'workspace.fileLimits.readOnly': { workspace: { fileLimits: { readOnly: ['/a.pdf'] } } },
  'workspace.fileLimits.writeOnly': { workspace: { fileLimits: { writeOnly: ['/out'] } } },
  'access.level.locked': { access: { level: 'locked' } },
  'access.level.read': { access: { level: 'read' } },
  'access.level.write': { access: { level: 'write' } },
  ...Object.fromEntries(['shell', 'search', 'web', 'subagents', 'skills'].flatMap((k) => [
    [`access.${k}.true`, { access: { [k]: true } }], [`access.${k}.false`, { access: { [k]: false } }]])),
  'access.sandbox': { access: { sandbox: 'read-only' } },
  'access.mcp.config': { access: { mcp: { configPath: '/m.json', grants: [grantFromClaude('mcp__files__read_file'), grantFromClaude('mcp__web')], only: true } } },
  'access.mcp.servers': { access: { mcp: { configPath: '/m.json', servers: SERVERS } } },
  'rules': { rules: RULE_TEXTS.map((t) => ruleFromClaude(t)) },
  'model.id': { model: { id: 'some-model' } },
  'model.harnessDefault': { model: { harnessDefault: true } },
  'model.effort': { model: { id: 'some-model', effort: 'high' } },
  'model.env': { model: { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' } } },
  'model.connection': { model: { connection: { kind: 'endpoint', via: 'direct', model: 'some-model', provider: 'openai' } } },
  'session.resume': { session: { resume: 'sess-1' } },
  'session.persist': { session: { persist: false } },
  'session.cold': { session: { cold: true } },
  'limits.turns': { limits: { turns: 3 } },
  'limits.spendUsd': { limits: { spendUsd: 1 } },
  'delegation.agents': { delegation: { agents: { helper: { description: 'd', prompt: 'p' } } } },
  'delegation.sharedInstructions': { delegation: { sharedInstructions: 'S' } },
  'context.skills': { context: { skills: ['/skills'] } },
  'context.memoryLoads': { context: { memoryLoads: '/log' } },
  'isolation.cleanEnv': { isolation: { cleanEnv: true, envAllow: ['PATH'] } },
  'isolation.env': { isolation: { env: { A: '1' } } },
  'isolation.runAs': { isolation: { runAs: 'agent' } },
  'isolation.userConfig': { isolation: { userConfig: 'signInOnly', runLoadsUserSettings: true } },
  'isolation.outwardGuard': { isolation: { outwardGuard: { logFile: '/log' } } },
  'observe.redact': { observe: { redact: ['secret'] } },
  'observe.partialText': { observe: { partialText: true } },
  'observe.subagentText': { observe: { subagentText: true } },
  'billing': { billing: { payer: 'a@x', kind: 'step', runId: 'r', threadId: 't' } },
  'test': { test: { mock: true, mockWriteTargets: ['/m'], argvInlineLimit: 10 } },
  'most': {
    bin: '/opt/cli', task: { instructions: 'S', instructionsMode: 'replace', prompt: 'P' }, workspace: { cwd: '/w', dirs: ['/d'], writeDirs: ['/o'] },
    access: { level: 'read', shell: false, web: true, subagents: true, mcp: { configPath: '/m.json', servers: SERVERS.slice(0, 2), only: true } },
    rules: RULE_TEXTS.slice(0, 6).map((t) => ruleFromClaude(t)), model: { id: 'some-model', effort: 'medium' },
    session: { resume: 'sess-1', persist: false }, limits: { turns: 5, spendUsd: 2 }, delegation: { agents: { helper: { description: 'd', prompt: 'p' } }, sharedInstructions: 'S' },
    context: { skills: ['/skills'] }, observe: { partialText: true, subagentText: true },
  },
};
const CTXS = { local: {}, remote: { remote: true }, acp: { driver: 'acp' } };

/** A harness's answers for every case and context, in the shape checkPlan returns. */
function plansOf(harness) {
  const out = {};
  for (const [name, part] of Object.entries(CASES)) {
    const request = makeRequest({ harness, ...part });
    out[name] = Object.fromEntries(Object.entries(CTXS).map(([c, ctx]) => [c, checkPlan(request, getEngine(harness).plan(request, ctx))]));
  }
  return out;
}

for (const harness of HARNESSES) {
  test(`${harness}: its plan answers for every pinned request`, () => {
    assertPinned(join(DIR, 'plans', `${harness}.json`), plansOf(harness));
  });
}

// ── the run-start gate ───────────────────────────────────────────────────────

let prevEnv;
beforeEach(() => {
  prevEnv = { mock: process.env.WORCA_MOCK, guard: process.env.WORCA_HOST_GUARD, broker: process.env.WORCA_BROKER_URL };
  delete process.env.WORCA_MOCK; delete process.env.WORCA_HOST_GUARD; delete process.env.WORCA_BROKER_URL;
});
afterEach(() => {
  for (const [k, v] of [['WORCA_MOCK', prevEnv.mock], ['WORCA_HOST_GUARD', prevEnv.guard], ['WORCA_BROKER_URL', prevEnv.broker]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

const GUARD_RULES = { deny: ['Bash(curl:*)', 'Bash(git push:*)', 'Read(.env*)', 'Write(/etc/**)', 'WebFetch', 'mcp__files__write_file'] };
const PROJECT_RULES = { deny: ['Bash(rm:*)', 'Read(secrets/**)'] };

const orch = (claude = {}) => createOrchestrator({ projectDir: '/tmp/plan-pins-proj', guardrailsId: 'permissive', claude: { mock: true, ...claude } });
const withNodes = (o, nodes) => { o.resolved = { nodeCtx: nodes }; return o; };
const stepOn = (harness) => ({
  n_plan: { nodeId: 'n_plan', kind: 'agent', key: 'planner', meta: { displayName: 'Plan' }, engine: harness, tools: [] },
  n_impl: { nodeId: 'n_impl', kind: 'agent', key: 'implementer', meta: { displayName: 'Implementation' }, engine: 'claude', tools: [] },
});

/** The gate's lines, or its refusal's message. */
const gate = (o) => { try { return { lines: o._engineGate() }; } catch (err) { return { refused: err.message }; } };

/** Each scenario: how the run is set up before the gate runs. */
const SCENARIOS = {
  'plain': (h) => withNodes(orch({ engine: h }), {}),
  'mixed run, one step on it': (h) => withNodes(orch(), stepOn(h)),
  'guardrail rules, not allowed unguarded': (h) => {
    const o = withNodes(orch({ engine: h }), {}); o.guardrailPermissionRules = GUARD_RULES; o.guardrailsId = 'strict'; return o;
  },
  'guardrail and project rules, allowed unguarded': (h) => {
    const o = withNodes(orch({ engine: h, allowUnguardedEngine: true }), {});
    o.guardrailPermissionRules = GUARD_RULES; o.guardrailsId = 'strict'; o._engineProjectRules = PROJECT_RULES; return o;
  },
  'host guard off, rules allowed unguarded': (h) => {
    process.env.WORCA_HOST_GUARD = '0';
    const o = withNodes(orch({ engine: h, allowUnguardedEngine: true }), {}); o.guardrailPermissionRules = GUARD_RULES; o.guardrailsId = 'strict'; return o;
  },
  'team cost limits': (h) => {
    const o = withNodes(orch({ engine: h }), {}); o.policyRun = { fields: { 'cost.pipelineLimitUsd': { kind: 'cap', value: 5 }, 'cost.totalLimitUsd': { kind: 'cap', value: 50 } } }; return o;
  },
};

for (const harness of OTHERS) {
  test(`${harness}: the run-start gate's lines and refusals`, () => {
    const out = {};
    for (const [name, setUp] of Object.entries(SCENARIOS)) {
      out[name] = gate(setUp(harness));
      delete process.env.WORCA_HOST_GUARD;
    }
    assertPinned(join(DIR, 'gate', `${harness}.json`), out);
  });
}

test('the pins cover every harness and every gap a gate line speaks for', () => {
  assert.deepEqual(HARNESSES, ['claude', 'codex', 'copilot', 'cursor', 'gemini', 'goose', 'opencode', 'qwen']);
  const gaps = new Set(OTHERS.flatMap((h) => harnessGaps(h, { adapterOf: getEngine }).map((g) => g.key)));
  const said = OTHERS.map((h) => JSON.stringify(JSON.parse(readFileSync(join(DIR, 'gate', `${h}.json`), 'utf8')).plain)).join('\n');
  for (const k of gaps) assert.match(said, new RegExp(`: no ${k} — `), k);
});
