// test/harness-cli-flags.test.mjs — every flag an adapter's argument builder can send is in the list the run-start CLI
// check compares with the installed CLI's help (cli-support.mjs). Each builder runs over a matrix of its inputs and
// every flag it emits must be declared, so the declared list cannot fall behind the builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCodexArgs, codexMcpOverrides, CODEX_CLI_FLAGS, CODEX_CHAT_ONLY_FLAGS, CODEX_ASK_LOCKDOWN } from '../src/core/engines/codex.mjs';
import { buildCopilotArgs, COPILOT_CLI_FLAGS } from '../src/core/engines/copilot.mjs';
import { buildCursorArgs, CURSOR_CLI_FLAGS } from '../src/core/engines/cursor.mjs';
import { buildGeminiArgs, GEMINI_CLI_FLAGS, GEMINI_CHAT_ONLY_FLAGS } from '../src/core/engines/gemini.mjs';
import { buildQwenArgs, QWEN_CLI_FLAGS, QWEN_CHAT_ONLY_FLAGS } from '../src/core/engines/qwen.mjs';
import { buildGooseArgs, GOOSE_CLI_FLAGS } from '../src/core/engines/goose.mjs';
import { buildOpencodeArgs, OPENCODE_CLI_FLAGS, OPENCODE_CLI_FLAGS_V2 } from '../src/core/engines/opencode.mjs';

/** The flags in an argv: tokens that start with `-` (a bare `-`, the stdin prompt, is not one), without `=value`. */
const flagsOf = (argv) => argv.filter((a) => typeof a === 'string' && /^-{1,2}[A-Za-z]/.test(a)).map((a) => a.split('=')[0]);

/** Every combination of the given options: each key takes each of its values. */
function matrix(dims) {
  let out = [{}];
  for (const [k, values] of Object.entries(dims)) out = out.flatMap((o) => values.map((v) => (v === undefined ? o : { ...o, [k]: v })));
  return out;
}

function sent(build, dims) {
  const all = new Set();
  for (const o of matrix(dims)) for (const f of flagsOf(build(o))) all.add(f);
  return [...all].sort();
}

const notDeclared = (flags, declared) => flags.filter((f) => !declared.includes(f));

test('codex: every flag of `codex exec` (fresh, resume, read-only, chat, MCP) is declared', () => {
  const mcp = codexMcpOverrides({ s: { command: 'x', args: ['a'], env: { K: 'v' } } }, { passEnv: ['K'], disabledTools: { s: ['t'] } });
  const flags = sent(buildCodexArgs, {
    systemPrompt: [undefined, 'S'], model: [undefined, 'gpt-5.5'], effort: [undefined, 'high'], resumeThreadId: [undefined, 't1'],
    addDirs: [undefined, ['/a']], sandbox: [undefined, 'read-only'], images: [undefined, ['/i.png']],
    lockdown: [undefined, [...CODEX_ASK_LOCKDOWN]], mcp: [undefined, mcp],
  });
  assert.deepEqual(notDeclared(flags, [...CODEX_CLI_FLAGS, ...CODEX_CHAT_ONLY_FLAGS]), []);
  // A step or helper job (no lockdown, no images) sends only the run flags.
  const run = sent(buildCodexArgs, { model: [undefined, 'm'], effort: [undefined, 'low'], resumeThreadId: [undefined, 't'], addDirs: [undefined, ['/a']], sandbox: [undefined, 'read-only'], mcp: [undefined, mcp] });
  assert.deepEqual(notDeclared(run, CODEX_CLI_FLAGS), []);
});

test('copilot: every flag of a run, a read-only job and a chat is declared', () => {
  const flags = sent(buildCopilotArgs, {
    sessionId: ['u'], resume: [false, true], model: [undefined, 'gpt-5.4'], effort: [undefined, 'high'], agent: [undefined, 'a'],
    addDirs: [undefined, ['/a']], mcpConfigFile: [undefined, '/m.json'], disableMcp: [undefined, ['n']], availableTools: [undefined, [], ['s']],
    excludedTools: [undefined, ['t']], deny: [undefined, ['shell(rm)']], usageFile: [undefined, '/u.json'], readOnly: [false, true], ask: [false, true],
    allowMcp: [undefined, ['s']],
  });
  assert.deepEqual(notDeclared(flags, COPILOT_CLI_FLAGS), []);
});

test('cursor: every flag is declared', () => {
  const flags = sent(buildCursorArgs, { prompt: ['p'], model: [undefined, 'm'], resumeChatId: [undefined, 'c'], approveMcps: [false, true] });
  assert.deepEqual(notDeclared(flags, CURSOR_CLI_FLAGS), []);
});

test('gemini and qwen: every flag of a run and a chat is declared; a run sends only the run flags', () => {
  const dims = { sessionId: ['s'], resume: [false, true], model: [undefined, 'm'], includeDirs: [[], ['/a']], mcpNames: [[], ['x']], ask: [false, true] };
  assert.deepEqual(notDeclared(sent(buildGeminiArgs, { ...dims, policyFile: [undefined, '/p.toml'] }), [...GEMINI_CLI_FLAGS, ...GEMINI_CHAT_ONLY_FLAGS]), []);
  assert.deepEqual(notDeclared(sent(buildGeminiArgs, { ...dims, ask: [false], policyFile: [undefined, '/p.toml'] }), GEMINI_CLI_FLAGS), []);
  assert.deepEqual(notDeclared(sent(buildQwenArgs, { ...dims, systemPrompt: [undefined, 'S'] }), [...QWEN_CLI_FLAGS, ...QWEN_CHAT_ONLY_FLAGS]), []);
  assert.deepEqual(notDeclared(sent(buildQwenArgs, { ...dims, ask: [false], systemPrompt: [undefined, 'S'] }), QWEN_CLI_FLAGS), []);
});

test('goose: every flag of `goose run` is declared', () => {
  const flags = sent(buildGooseArgs, { model: [undefined, 'openai/gpt-5.4'], systemPrompt: [undefined, 'S'], sessionName: ['n'], resume: [false, true],
    extensions: [[], ['/w.sh']], ask: [false, true] });
  assert.deepEqual(notDeclared(flags, GOOSE_CLI_FLAGS), []);
});

test('opencode: every flag of `opencode run` is declared for its major', () => {
  const dims = { agent: [undefined, 'a'], model: [undefined, 'anthropic/x', 'opencode/big-pickle'], effort: [undefined, 'high'], sessionId: [undefined, 's'] };
  assert.deepEqual(notDeclared(sent(buildOpencodeArgs, { ...dims, major: [1] }), OPENCODE_CLI_FLAGS), []);
  assert.deepEqual(notDeclared(sent(buildOpencodeArgs, { ...dims, major: [2] }), OPENCODE_CLI_FLAGS_V2), []);
});

test('every declared flag is one the builder can send: the lists hold no stale entry', () => {
  // The inverse check: a flag the builder no longer sends would make the run-start check refuse for nothing.
  const mcp = codexMcpOverrides({ s: { command: 'x' } });
  const codex = sent(buildCodexArgs, { model: [undefined, 'm'], effort: [undefined, 'e'], systemPrompt: [undefined, 'S'], resumeThreadId: [undefined, 't'], addDirs: [undefined, ['/a']],
    sandbox: [undefined, 'read-only'], images: [undefined, ['/i']], lockdown: [undefined, [...CODEX_ASK_LOCKDOWN]], mcp: [undefined, mcp] });
  assert.deepEqual(notDeclared([...CODEX_CLI_FLAGS, ...CODEX_CHAT_ONLY_FLAGS], codex), []);
  const copilot = sent(buildCopilotArgs, { sessionId: ['u'], resume: [false, true], model: [undefined, 'm'], effort: [undefined, 'high'], agent: [undefined, 'a'], addDirs: [undefined, ['/a']],
    mcpConfigFile: [undefined, '/m'], disableMcp: [undefined, ['n']], availableTools: [undefined, ['s']], excludedTools: [undefined, ['t']], deny: [undefined, ['d']],
    usageFile: [undefined, '/u'], readOnly: [false, true], ask: [false, true] });
  assert.deepEqual(notDeclared(COPILOT_CLI_FLAGS, copilot), []);
  assert.deepEqual(notDeclared(CURSOR_CLI_FLAGS, sent(buildCursorArgs, { prompt: ['p'], model: [undefined, 'm'], resumeChatId: [undefined, 'c'], approveMcps: [false, true] })), []);
  const fam = { sessionId: ['s'], resume: [false, true], model: [undefined, 'm'], includeDirs: [[], ['/a']], mcpNames: [[]], ask: [false, true] };
  assert.deepEqual(notDeclared([...GEMINI_CLI_FLAGS, ...GEMINI_CHAT_ONLY_FLAGS], sent(buildGeminiArgs, { ...fam, policyFile: [undefined, '/p'] })), []);
  assert.deepEqual(notDeclared([...QWEN_CLI_FLAGS, ...QWEN_CHAT_ONLY_FLAGS], sent(buildQwenArgs, { ...fam, systemPrompt: [undefined, 'S'] })), []);
  assert.deepEqual(notDeclared(GOOSE_CLI_FLAGS, sent(buildGooseArgs, { model: [undefined, 'openai/m'], systemPrompt: [undefined, 'S'], sessionName: ['n'], resume: [false, true], extensions: [[], ['/w']], ask: [false, true] })), []);
  const oc = { agent: [undefined, 'a'], model: [undefined, 'anthropic/x'], effort: [undefined, 'high'], sessionId: [undefined, 's'] };
  assert.deepEqual(notDeclared(OPENCODE_CLI_FLAGS, sent(buildOpencodeArgs, { ...oc, major: [1] })), []);
  assert.deepEqual(notDeclared(OPENCODE_CLI_FLAGS_V2, sent(buildOpencodeArgs, { ...oc, major: [2] })), []);
});
