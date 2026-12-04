// test/harness-facts.test.mjs — the harness facts (src/shared/harness/) are the one description of each harness: the
// adapter registry and every table derived from them say the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HARNESS_FACTS, harnessNames, factsOf, harnessesWhere, defaultHarness } from '../src/shared/harness/index.mjs';
import * as harness from '../src/shared/harness/index.mjs';
import { COPILOT_PROVIDER } from '../src/shared/providers.mjs';
import { ENGINES, SESSION_SUBAGENTS_VERIFIED, SIGN_IN_ENGINE_NAMES } from '../src/shared/engine-switch.mjs';
import * as modelEnv from '../src/core/model-env.mjs';
import { HARNESS_EFFORTS, SIGNIN_LABELS } from '../src/shared/connections.mjs';
import * as specs from '../src/core/engines/cli-specs.mjs';
import { ENGINE_SETUP } from '../src/shared/engine-setup.mjs';
import { listEngines } from '../src/core/engines/index.mjs';
import { ROLE_DEFAULT_HARNESSES } from '../src/core/role-defaults.mjs';
import { DESIGN_ENGINE_NAMES } from '../src/shared/design-names.mjs';
import { ENGINE_SANDBOX } from '../src/core/exec-env/policy.mjs';
import { capabilities } from '../src/core/helper-call/profiles.mjs';
import { CLAUDE_INSTRUCTION_FILES, CLAUDE_INSTRUCTION_GLOBS } from '../src/core/engines/claude.mjs';
import { CODEX_INSTRUCTION_FILES, CODEX_RESUME_NOT_FOUND_RE } from '../src/core/engines/codex.mjs';
import { COPILOT_INSTRUCTION_FILES, COPILOT_INSTRUCTION_GLOBS, COPILOT_RESUME_NOT_FOUND_RE } from '../src/core/engines/copilot.mjs';
import { CURSOR_INSTRUCTION_FILES, CURSOR_INSTRUCTION_GLOBS } from '../src/core/engines/cursor.mjs';
import { GEMINI_INSTRUCTION_FILES } from '../src/core/engines/gemini.mjs';
import { GOOSE_INSTRUCTION_FILES } from '../src/core/engines/goose.mjs';
import { OPENCODE_INSTRUCTION_FILES } from '../src/core/engines/opencode.mjs';
import { QWEN_INSTRUCTION_FILES } from '../src/core/engines/qwen.mjs';

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

test('one facts file per adapter, in the registry\'s order; every file names itself', () => {
  assert.deepEqual(harnessNames, listEngines().map((e) => e.name).filter((n) => n !== 'mock'));
  for (const n of harnessNames) assert.equal(HARNESS_FACTS[n].name, n);
  assert.equal(factsOf(undefined), HARNESS_FACTS.claude);
  assert.equal(factsOf('nope'), null);
  assert.equal(defaultHarness(), 'claude');
});

test('engine-switch.mjs ENGINES and SESSION_SUBAGENTS_VERIFIED say what the facts say', () => {
  for (const n of harnessNames) {
    const f = HARNESS_FACTS[n];
    assert.deepEqual(ENGINES[n], { label: f.label, models: f.models, cost: f.cost, subagents: f.subagents, helpers: f.helpers, beta: f.beta, signin: f.signin, chat: f.chat, sandbox: f.sandbox }, n);
  }
  assert.deepEqual(Object.keys(ENGINES), harnessNames);
  for (const [n, v] of Object.entries(SESSION_SUBAGENTS_VERIFIED)) assert.equal(HARNESS_FACTS[n].session.subagentsVerified, v, n);
});

test('model-env.mjs and connections.mjs: efforts, helper slots, sign-in words, model id hints', () => {
  for (const n of harnessNames) {
    assert.deepEqual([...modelEnv.effortsForEngine(n)], [...HARNESS_FACTS[n].efforts], `${n} efforts`);
    assert.deepEqual([...HARNESS_EFFORTS[n]], [...HARNESS_FACTS[n].efforts], `${n} HARNESS_EFFORTS`);
    assert.equal(SIGNIN_LABELS[n], HARNESS_FACTS[n].signIn.label, n);
    assert.equal(modelEnv.ownSignInNote(n), HARNESS_FACTS[n].signIn.note, n);
    assert.equal(modelEnv.modelIdProblem(n, 'bare'), HARNESS_FACTS[n].modelIdHint, n);
  }
  assert.deepEqual(modelEnv.HELPER_ENGINES, harnessesWhere((f) => f.helperSlots));
  assert.deepEqual([...ROLE_DEFAULT_HARNESSES], [...harnessesWhere((f) => f.roleDefaults)]);
  for (const [name, list] of Object.entries({ CODEX_EFFORTS: 'codex', COPILOT_EFFORTS: 'copilot', GOOSE_EFFORTS: 'goose', OPENCODE_EFFORTS: 'opencode', QWEN_EFFORTS: 'qwen', GEMINI_EFFORTS: 'gemini', CURSOR_EFFORTS: 'cursor', EFFORTS: 'claude' })) {
    assert.deepEqual([...modelEnv[name]], [...HARNESS_FACTS[list].efforts], name);
  }
});

test('the CLI specs, the setup dialog, Design, the sandbox and the helper calls read the facts', () => {
  for (const n of harnessNames) {
    const f = HARNESS_FACTS[n];
    assert.deepEqual(pick(specs.ENGINE_CLIS[n], ['id', 'envVar', 'allowNode']), { id: n, envVar: f.cli.envVar, allowNode: f.cli.allowNode }, n);
    assert.equal(specs.ENGINE_CLIS[n].label, f.cli.label, n);
    if (ENGINE_SETUP[n]) assert.equal(ENGINE_SETUP[n].binVar, f.cli.envVar, n);   // Cursor has no setup entry (no chat)
    const cap = capabilities(n);
    assert.deepEqual([cap.keepsCopy, cap.deletesSession, cap.files], [f.helperCalls.keepsCopy, f.helperCalls.deletesSession, f.helperCalls.files], n);
  }
  assert.deepEqual([...DESIGN_ENGINE_NAMES], [...harnessesWhere((f) => f.design)]);
  assert.deepEqual(Object.keys(ENGINE_SANDBOX), [...harnessesWhere((f) => f.sandbox)]);
  const minOf = { codex: specs.CODEX_MIN_VERSION, copilot: specs.COPILOT_MIN_VERSION, cursor: specs.CURSOR_MIN_VERSION, gemini: specs.GEMINI_MIN_VERSION,
    qwen: specs.QWEN_MIN_VERSION, goose: specs.GOOSE_MIN_VERSION, opencode: specs.OPENCODE_MIN_VERSION };
  const flagsOf = { codex: specs.CODEX_CLI_FLAGS, copilot: specs.COPILOT_CLI_FLAGS, cursor: specs.CURSOR_CLI_FLAGS, gemini: specs.GEMINI_CLI_FLAGS,
    qwen: specs.QWEN_CLI_FLAGS, goose: specs.GOOSE_CLI_FLAGS, opencode: specs.OPENCODE_CLI_FLAGS };
  for (const n of Object.keys(minOf)) {
    assert.equal(minOf[n], HARNESS_FACTS[n].cli.minVersion, n);
    assert.deepEqual([...flagsOf[n]], [...HARNESS_FACTS[n].cli.flags], n);
  }
  assert.deepEqual([...specs.OPENCODE_CLI_FLAGS_V2], [...HARNESS_FACTS.opencode.cli.flagsV2]);
  assert.equal(specs.OPENCODE_MIN_V2, HARNESS_FACTS.opencode.cli.minVersionV2);
});

test('the adapters\' instruction files and lost-conversation answers are the facts\'', () => {
  const files = { claude: [CLAUDE_INSTRUCTION_FILES, CLAUDE_INSTRUCTION_GLOBS], codex: [CODEX_INSTRUCTION_FILES, []], copilot: [COPILOT_INSTRUCTION_FILES, COPILOT_INSTRUCTION_GLOBS],
    cursor: [CURSOR_INSTRUCTION_FILES, CURSOR_INSTRUCTION_GLOBS], gemini: [GEMINI_INSTRUCTION_FILES, []], goose: [GOOSE_INSTRUCTION_FILES, []],
    opencode: [OPENCODE_INSTRUCTION_FILES, []], qwen: [QWEN_INSTRUCTION_FILES, []] };
  for (const [n, [f, g]] of Object.entries(files)) {
    assert.deepEqual([...f], [...HARNESS_FACTS[n].instructionFiles], n);
    assert.deepEqual([...g], [...HARNESS_FACTS[n].instructionGlobs], n);
  }
  assert.equal(String(CODEX_RESUME_NOT_FOUND_RE), String(HARNESS_FACTS.codex.session.lostConversation));
  assert.equal(String(COPILOT_RESUME_NOT_FOUND_RE), String(HARNESS_FACTS.copilot.session.lostConversation));
});

test('the offline mock stands in for a harness with that harness\'s plan and facts (C7)', async () => {
  const { getEngine } = await import('../src/core/engines/index.mjs');
  for (const h of ['claude', 'codex', 'qwen']) {
    const real = getEngine(h);
    const mock = getEngine(h, { mock: true });
    assert.equal(mock.name, 'mock');
    assert.equal(mock.standsIn, h);
    assert.equal(mock.plan, real.plan);
    assert.equal(mock.facts.label, HARNESS_FACTS[h].label);
    assert.equal(getEngine(h, { mock: true }), mock, 'one mock per harness');
  }
  assert.equal(getEngine('mock', { mock: true }).standsIn, undefined);
});

// ── the helpers that replace harness-name comparisons (plans/harness-contract-plan.md Phase 4) ───────────────────
// Each row: the helper, and the comparison it replaced, written out. Every harness, and the inputs a call site can hold
// that are no harness: a missing name, an empty one, the mock and an unknown one.
const ODD = [undefined, null, '', 'mock', 'nextcli'];
const NAME_HELPERS = [
  ['isDefaultHarness', (n) => n === 'claude'],
  ['probesSignIn', (n) => n === 'claude'],
  ['keepsOwnJobKeys', (n) => n === 'claude'],
  ['takesModelEfforts', (n) => n === 'claude'],
  ['hasHookTelemetry', (n) => n === 'claude'],
  ['namesOwnModels', (n) => n === 'copilot'],
  ['chatUnverified', (n) => n === 'cursor'],
  ['shortLabelOf', (n) => (n === 'codex' ? 'Codex' : null)],
  ['hasRoleDefaults', (n) => n === 'claude' || n === 'codex'],
  // Both replace `SIGN_IN_ENGINE_NAMES.includes(n) || n === 'copilot'`: where an empty role runs the tool's own default
  // model, and where a connection to the harness has no endpoint fields.
  ['runsOwnDefaultModel', (n) => SIGN_IN_ENGINE_NAMES.includes(n) || n === 'copilot'],
  ['reachesNoEndpoint', (n) => SIGN_IN_ENGINE_NAMES.includes(n) || n === 'copilot'],
  ['reachesEndpointItself', (n) => n === 'codex'],
  ['brokerSigns', (n) => n === 'claude'],
  ['vendorOf', (n) => (n === 'claude' ? 'anthropic' : n === 'codex' ? 'openai' : null)],
  ['loadsClaudeRules', (n) => !n || n === 'claude'],
  // These two read a missing name as the default harness, as their callers in harness/presets.mjs always did.
  ['takesRoutingEnv', (n) => !n || n === 'claude'],
  ['readsOwnFiles', (n) => !n || n === 'claude'],
];

test('each name helper gives what the comparison it replaced gave, for every harness and every odd input', () => {
  for (const [name, was] of NAME_HELPERS) {
    assert.equal(typeof harness[name], 'function', name);
    for (const n of [...harnessNames, ...ODD]) assert.equal(harness[name](n), was(n), `${name}(${JSON.stringify(n)})`);
  }
});

test('the new facts are Claude Code\'s alone, and the Copilot provider id is the provider\'s, not a harness fact', () => {
  for (const k of ['signInProbe', 'ownJobKeys', 'modelEfforts']) {
    assert.deepEqual(harnessesWhere((f) => f[k] === true), ['claude'], k);
    for (const n of harnessNames) assert.equal(typeof HARNESS_FACTS[n][k], 'boolean', `${n}.${k}`);
  }
  assert.deepEqual(harnessesWhere((f) => f.ownModelNames === true), ['copilot']);
  assert.equal(COPILOT_PROVIDER, 'copilot');
});
