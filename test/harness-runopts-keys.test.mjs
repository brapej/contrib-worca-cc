// test/harness-runopts-keys.test.mjs — every option a pipeline step's runOpts can set is one the request shim maps
// (test/helpers/legacy-request.mjs LEGACY_OPTION_KEYS). A key runOpts gains and the shim does not know would reach no harness without
// a word (the F17 class): this builds runOpts over a matrix of contexts and fails on any such key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { stepRequest } from '../src/core/phases.mjs';
import { runOpts } from './helpers/legacy-views.mjs';
import { LEGACY_OPTION_KEYS } from './helpers/legacy-request.mjs';

const base = () => ({ projectDir: tmpdir(), pipelineDir: tmpdir(), harnessOpts: { mock: true }, node: { id: 'n_x', key: 'implementer', tools: ['Read'], fanOut: false } });

/** Contexts that switch on each optional part of runOpts. */
const CONTEXTS = [
  {},
  { harnessOpts: { mock: true, model: 'opus', effort: 'high', cliDefault: true, permissionMode: 'acceptEdits', permissionRules: { deny: ['Bash(curl:*)'] }, envScrub: true, envAllowlist: ['X'], bin: '/b', engine: 'codex', execEnv: { remote: false } } },
  { node: { id: 'n_x', key: 'implementer', tools: ['Read'], fanOut: true, subagentEffort: 'high' } },
  { workMode: 'folder' }, { workMode: 'none' },
  { pluginsOff: true, claudeSettingSources: ['project', 'user'] }, { claudeSettingSources: null },
  { tryGuard: { logFile: '/l' } }, { mcpStrict: true, mcpDisallowed: ['mcp__a__b'] },
  { mcpConfigPath: '/m.json', mcpServerGrants: ['mcp__a'], mcpEnv: { A: '1' }, mcpRedact: ['s'] },
  { memoryMount: '/mem', memoryBlock: '## mem', memoryLoadLog: '/log' }, { skillPluginDirs: ['/p'] },
  { resumeSessionId: 'r', mcpjsonProjectDir: '/proj', runRoot: '/run' },
  { coldRedispatch: true },
];

test('every key runOpts sets is one the request shim maps, and the request is built without a word', () => {
  const seen = new Set();
  for (const c of CONTEXTS) {
    const ctx = { ...base(), ...c, harnessOpts: { ...base().harnessOpts, ...(c.harnessOpts || {}) } };
    for (const k of Object.keys(runOpts(ctx, { role: 'implementer', prompt: 'P', systemPrompt: 'S', allowedTools: ['Read'] }))) seen.add(k);
    assert.ok(stepRequest(ctx, { role: 'implementer', prompt: 'P', systemPrompt: 'S', allowedTools: ['Read'] }));
  }
  assert.deepEqual([...seen].filter((k) => !LEGACY_OPTION_KEYS.includes(k)), []);
  assert.ok(seen.size >= 35, `${seen.size} keys seen`);
});

test('the run manifest hashes what worca passed a step the same way as when steps spoke the older options (R10)', async () => {
  const { createHash } = await import('node:crypto');
  const { worcaSettingsHash } = await import('../src/core/graph/exec-manifest.mjs');
  const { legacyFromRequest } = await import('./helpers/legacy-request.mjs');
  const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
  for (const c of [{}, CONTEXTS[1], { mcpStrict: true, mcpDisallowed: ['mcp__a__b'] }, { claudeSettingSources: null }, { pluginsOff: true }]) {
    const ctx = { ...base(), ...c, harnessOpts: { ...base().harnessOpts, ...(c.harnessOpts || {}) } };
    const request = stepRequest(ctx, { role: 'implementer', prompt: 'P', systemPrompt: 'S', allowedTools: ['Read', 'Bash'] });
    const o = legacyFromRequest(request);
    const before = sha(JSON.stringify({ tools: o.tools ?? o.allowedTools ?? null, permissionRules: o.permissionRules ?? null,
      extraSettings: o.extraSettings ?? null, disallowedTools: o.disallowedTools ?? null, settingSources: o.settingSources ?? null }));
    assert.equal(worcaSettingsHash(request), before, JSON.stringify(c));
  }
  // One fixed step, pinned: the hash two runs of the same setup compare by.
  const fixed = stepRequest({ ...base(), harnessOpts: { mock: true, permissionRules: { deny: ['Bash(curl:*)'] } } },
    { role: 'implementer', prompt: 'P', systemPrompt: 'S', allowedTools: ['Read', 'Bash'] });
  assert.equal(worcaSettingsHash(fixed), sha(JSON.stringify({ tools: ['Read', 'Bash', 'WebFetch', 'ToolSearch'], permissionRules: { deny: ['Bash(curl:*)'] },
    extraSettings: { autoMemoryEnabled: false }, disallowedTools: null, settingSources: ['project'] })));
});
