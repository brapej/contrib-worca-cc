// test/harness-plan-gate.test.mjs — the adapters' plans (engines/<name>-plan.mjs) give the run-start gate the same
// answers its own helpers gave, over a matrix of rule sets and harnesses: the same rules it cannot hold, the same it
// holds only in part, in the same order. The gate reads the plans; its words and their order stay its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEngine, listEngines } from '../src/core/engines/index.mjs';
import { factsOf } from '../src/shared/harness/index.mjs';
import { ruleGate, planFor, refusals, consentNeeded, checkPlan, setFields, ANSWERS } from '../src/core/harness/plan.mjs';
import { makeRequest } from '../src/core/harness/request.mjs';
import { rulesFromClaude } from '../src/core/harness/rules.mjs';
import { listBuiltinGuardrailSets } from '../src/core/guardrail-store.mjs';
import { guardrailsToPermissionRules, gateRules } from '../src/core/guardrails.mjs';
import { ASK_DENY_RULES } from '../src/core/ask/deny-rules.mjs';
import { requestFromLegacy } from './helpers/legacy-request.mjs';

const HARNESSES = listEngines().map((e) => e.name).filter((n) => n !== 'mock');

/** The gate's helpers as they were (run-harness.mjs _engineUnenforced / _enginePartial before the plans); the old
 *  permissionRules flag was false exactly where the facts hold no rule. */
function oldGate(rules, name) {
  const has = rules && Object.values(rules).some((v) => Array.isArray(v) && v.length);
  if (name === 'claude' || !has) return { unenforced: [], partial: [] };
  const adapter = getEngine(name);
  const noRules = factsOf(name)?.rules === 'none';
  const unenforced = noRules ? Object.values(rules).flat().filter((r) => typeof r === 'string')
    : typeof adapter.unenforcedRules === 'function' ? adapter.unenforcedRules(rules) : [];
  const partial = !noRules && typeof adapter.partialRules === 'function' ? adapter.partialRules(rules) : [];
  return { unenforced, partial };
}

const RULE_SETS = [
  ...listBuiltinGuardrailSets().map((s) => guardrailsToPermissionRules(s.settings)).filter(Boolean),
  ...listBuiltinGuardrailSets().map((s) => gateRules(guardrailsToPermissionRules(s.settings))).filter(Boolean),
  { deny: [...ASK_DENY_RULES] },
  { deny: ['Bash(git push:*)', 'Bash(curl:*)', 'Bash(rm -rf $HOME)', 'Read(~/.ssh/**)', 'Edit(/etc/**)', 'Write(/x)', 'WebFetch', 'WebSearch', 'Bash', 'mcp__github', 'mcp__github__delete_repo', 'mcp__pg__*', 'Agent(Explore)', 'Skill'] },
  { deny: ['Bash', 'WebSearch', 'WebFetch'] },
  { deny: [] },
];

test('every harness: the plan\'s unheld and partly held rules are the old helpers\', in order', () => {
  for (const name of HARNESSES) {
    for (const rules of RULE_SETS) {
      assert.deepEqual(ruleGate(name, rules, { adapterOf: getEngine }), oldGate(rules, name), `${name} ${JSON.stringify(rules).slice(0, 80)}`);
    }
  }
});

test('a hand-edited rule with a space or tab around it is judged as the trimmed rule is', () => {
  const clean = { deny: ['Task', 'Bash(git push:*)', 'WebFetch', 'Glob', 'Read(./.env)'] };
  const spaced = { deny: [' Task', 'Bash(git push:*) ', ' WebFetch', 'Glob ', 'Read(./.env)\t'] };
  for (const name of HARNESSES) {
    assert.deepEqual(ruleGate(name, spaced, { adapterOf: getEngine }), ruleGate(name, clean, { adapterOf: getEngine }), name);
  }
  assert.ok(ruleGate('codex', spaced, { adapterOf: getEngine }).unenforced.length, 'the gate still has something to ask');
});

test('every plan answers every field a pinned request sets, with a known answer', () => {
  const base = requestFromLegacy({ cwd: '/w', prompt: 'p', systemPrompt: 's', model: 'm', effort: 'high', maxTurns: 3, maxBudgetUsd: 1,
    agents: { a: { prompt: 'x' } }, pluginDirs: ['/p'], resumeSessionId: 'r', permissionRules: { deny: ['Bash(curl:*)'] }, envScrub: true }, { readMcp: false });
  for (const name of HARNESSES) {
    const answers = getEngine(name).plan(makeRequest({ ...base, harness: name }), {});
    const checked = checkPlan(makeRequest({ ...base, harness: name }), answers);
    for (const a of checked) assert.ok(ANSWERS.includes(a.answer), `${name} ${a.field}`);
    assert.deepEqual(checked.map((a) => a.field), setFields(base), name);
    assert.ok(!checked.some((a) => a.why === 'the harness gives no answer for it'), `${name}: an unanswered field`);
  }
});

test('known answers: read access, file limits, spend, Claude Code holds everything', () => {
  const ask = (name, legacy, ctx = {}) => checkPlan(makeRequest({ ...requestFromLegacy(legacy, { readMcp: false }), harness: name }),
    getEngine(name).plan(makeRequest({ ...requestFromLegacy(legacy, { readMcp: false }), harness: name }), ctx));
  for (const name of ['cursor', 'gemini', 'goose', 'opencode', 'qwen']) {
    assert.equal(refusals(ask(name, { sandbox: 'read-only' })).length, 1, `${name}: a read-only job is refused`);
  }
  assert.equal(refusals(ask('codex', { sandbox: 'read-only' })).length, 0, 'codex holds read-only');
  assert.equal(refusals(ask('gemini', { askLockdown: true, sandbox: 'read-only' })).length, 0, 'a locked chat runs on gemini');
  assert.equal(refusals(ask('cursor', { askLockdown: true, sandbox: 'read-only' })).length, 1, 'cursor has no lockdown');
  assert.equal(refusals(ask('codex', { readGuard: '/abs/f' })).length, 1, 'file limits are Claude Code hooks');
  assert.ok(ask('claude', { readGuard: '/abs/f', maxBudgetUsd: 1, noSessionPersistence: true }).every((a) => a.answer === 'held'));
  const on = (answers, field) => answers.find((a) => a.field === field)?.answer;
  assert.equal(on(ask('copilot', { maxBudgetUsd: 1 }), 'limits.spendUsd'), 'dropped', 'copilot reports no cost');
  assert.equal(on(ask('codex', { maxBudgetUsd: 1 }), 'limits.spendUsd'), 'worca');
  const goose = ask('goose', { permissionRules: { deny: ['Bash(curl:*)'] } });
  assert.equal(on(goose, 'rules[0]'), 'dropped');
  assert.equal(consentNeeded(goose).length, 1, 'a dropped rule needs consent');
});

test('MCP servers: a sandbox run drops what the harness cannot attach there', () => {
  const servers = [{ name: 'local', def: { command: 'x' } }, { name: 'web', def: { url: 'https://m' } }];
  const answersOf = (name, ctx) => planFor(name, { access: { level: 'write', mcp: { servers } } }, ctx, { adapterOf: getEngine })
    .filter((a) => a.field.startsWith('access.mcp.servers')).map((a) => a.answer);
  assert.deepEqual(answersOf('codex', { remote: true }), ['dropped', 'dropped']);
  assert.deepEqual(answersOf('copilot', { remote: true }), ['dropped', 'held']);
  assert.deepEqual(answersOf('cursor', { remote: true }), ['dropped', 'held']);
  assert.deepEqual(answersOf('codex', {}), ['held', 'dropped'], 'codex attaches stdio servers only');
  assert.deepEqual(answersOf('claude', { remote: true }), ['held', 'held']);
  void rulesFromClaude;
});

test('a pipeline step says a drop the gate does not report: Gemini\'s effort on another model, a spend cap no cost counts', async () => {
  const { runStep } = await import('../src/core/harness/run-step.mjs');
  const lines = [];
  const run = (legacy) => runStep(makeRequest({ ...requestFromLegacy({ mock: true, prompt: 'p', asAgent: true, onEvent: (e) => { if (e.type === 'stderr') lines.push(e.text); }, ...legacy }, { readMcp: false }) }));
  await run({ engine: 'gemini', model: 'gemma-x', effort: 'high' });
  await run({ engine: 'copilot', maxBudgetUsd: 1 });
  await run({ engine: 'cursor', effort: 'high' });                 // the gate's own line ("no effort") covers it
  await run({ engine: 'gemini', model: 'gemma-x', effort: 'high', spawnKind: 'aux' });   // not a pipeline step
  assert.deepEqual(lines, [
    '[worca] gemini: the effort held only in part — it applies to the Gemini 2.5 and 3 models only',
    '[worca] copilot: the spend cap not held — it reports no cost, so no cap can count its spend',
  ]);
});
