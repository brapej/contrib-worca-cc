// test/harness-legacy-roundtrip.test.mjs — the legacy shim (src/core/harness/legacy.mjs) against every option shape the
// snapshot net pinned (test/fixtures/option-snapshots): runClaude's options become a request and come back unchanged,
// and what the adapter's run gets from the request is exactly what it got before the contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requestFromLegacy, legacyFromRequest, adapterOptions, mockOptions, unknownOptionKeys, LEGACY_OPTION_KEYS, ADAPTER_OPTION_KEYS } from '../src/core/harness/legacy.mjs';
import { OPTION_DIR, plainOptions } from './helpers/spawn-snapshot.mjs';
import { getEngine } from '../src/core/engines/index.mjs';

const UNDEF = '<undefined>';
/** A pinned option shape as runClaude reads it: a key that is present but undefined is the same as a missing one. */
const present = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== UNDEF));
const plain = (o) => plainOptions(o, (s) => s);

/** Every pinned call: its caller options and what its adapter got, paired in order. */
function pinnedCalls() {
  const out = [];
  const callerDir = join(OPTION_DIR, 'caller');
  for (const f of readdirSync(callerDir).filter((x) => x.endsWith('.json')).sort()) {
    const adapterFile = join(OPTION_DIR, 'adapter', f);
    const callers = JSON.parse(readFileSync(join(callerDir, f), 'utf8'));
    const adapters = existsSync(adapterFile) ? JSON.parse(readFileSync(adapterFile, 'utf8')) : [];
    callers.forEach((c, i) => out.push({ name: `${f}#${i}`, caller: c, adapter: adapters[i] || null }));
  }
  const mockDir = join(OPTION_DIR, 'mock');
  for (const f of readdirSync(mockDir).filter((x) => x.endsWith('.json')).sort()) {
    const doc = JSON.parse(readFileSync(join(mockDir, f), 'utf8'));
    const callers = JSON.parse(readFileSync(join(OPTION_DIR, 'mock-caller', f), 'utf8'));
    callers.caller.forEach((c, i) => out.push({ name: `mock/${f}#${i}`, caller: c, adapter: doc.adapter[i] || null }));
  }
  return out;
}

const CALLS = pinnedCalls();

test('the snapshot net pins enough calls to judge the shim', () => {
  // A caller that builds its request itself pins no runClaude options (its caller file is []): the calls through the shim
  // shrink as callers move, and every one left still pairs with what its adapter got.
  assert.ok(CALLS.length >= 1, `${CALLS.length} pinned calls through runClaude`);
  for (const c of CALLS) assert.ok(c.adapter, `${c.name}: a pinned call without the adapter options it led to`);
  assert.equal(LEGACY_OPTION_KEYS.length, 63);
  assert.equal(ADAPTER_OPTION_KEYS.length, 56, 'rawEvents and agentsViaFile are runStep\'s turn switches, never adapter input');
});

test('legacyFromRequest(requestFromLegacy(o)) is o, for every pinned caller', () => {
  for (const { name, caller } of CALLS) {
    const o = present(caller);
    assert.deepEqual(unknownOptionKeys(o), [], `${name}: an option runClaude does not read`);
    assert.deepEqual(plain(legacyFromRequest(requestFromLegacy(o, { readMcp: false }))), plain(o), name);
  }
});

test('adapterOptions(requestFromLegacy(o)), or the adapter\'s own input from it, is what the adapter got, for every pinned call', () => {
  for (const { name, caller, adapter } of CALLS) {
    if (!adapter) continue;
    const request = requestFromLegacy(present(caller), { readMcp: false });
    const engine = adapter.engine === 'mock' ? null : getEngine(adapter.engine);
    const reads = engine?.reads;
    const got = adapter.engine === 'mock' ? mockOptions(request) : engine.input ? engine.input(request, {})
      : adapterOptions(request, { adapterName: adapter.engine, defaultBin: 'claude', ...(reads ? { reads } : {}) });
    // Defaults the runner applies are this process's (cwd) and a no-op listener; the pins scrubbed the first. The MCP
    // servers on the access were read from a file this test does not have (readMcp: false).
    const want = structuredClone(adapter.opts);
    if (want.access?.mcp) delete want.access.mcp.servers;
    const norm = plain(got);
    if (present(caller).cwd === undefined) norm.cwd = want.cwd;
    assert.deepEqual(norm, want, name);
  }
});

test('runClaude names an option it does not read: once as a warning, or it throws under WORCA_STRICT_OPTIONS', async () => {
  const { runClaude } = await import('../src/core/claude-runner.mjs');
  const prev = { strict: process.env.WORCA_STRICT_OPTIONS, mock: process.env.WORCA_MOCK };
  try {
    process.env.WORCA_STRICT_OPTIONS = '1';
    await assert.rejects(runClaude({ mock: true, prompt: 'p', notAnOption: 1 }), /runClaude: unknown option "notAnOption"/);
    delete process.env.WORCA_STRICT_OPTIONS;
    process.env.WORCA_MOCK = '1';
    const warned = [];
    const warn = console.warn;
    console.warn = (m) => warned.push(String(m));
    try {
      await runClaude({ mock: true, prompt: 'p', alsoNotAnOption: 1 });
      await runClaude({ mock: true, prompt: 'p', alsoNotAnOption: 2 });
    } finally { console.warn = warn; }
    assert.deepEqual(warned.filter((m) => m.includes('alsoNotAnOption')), ['[worca] runClaude: unknown option "alsoNotAnOption" is ignored']);
  } finally {
    for (const [k, v] of [['WORCA_STRICT_OPTIONS', prev.strict], ['WORCA_MOCK', prev.mock]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('the test helper: runLegacy runs old options as a request, asLegacyRunner hands a fake the old options back', async () => {
  const { runLegacy, asLegacyRunner } = await import('./helpers/legacy-runner.mjs');
  const { makeRequest } = await import('../src/core/harness/request.mjs');
  const { _spawnTap } = await import('../src/core/harness/run-step.mjs');
  const seen = [];
  const prev = _spawnTap.fn;
  _spawnTap.fn = (kind, a) => { if (kind !== 'adapter') seen.push([kind, a]); };
  let res;
  try { res = await runLegacy({ mock: true, prompt: 'hello', model: 'm1', cwd: process.cwd() }); } finally { _spawnTap.fn = prev; }
  assert.equal(res.exitCode, 0);
  assert.deepEqual(seen.map(([k]) => k), ['caller', 'request']);
  assert.equal(seen[1][1].task.prompt, 'hello');
  assert.equal(seen[1][1].model.id, 'm1');

  const got = [];
  const runner = asLegacyRunner((o) => { got.push(o); return { text: 'ok', exitCode: 0 }; });
  const out = runner(makeRequest({ task: { prompt: 'p', instructions: 's' }, model: { id: 'm2' }, workspace: { git: false } }));
  assert.deepEqual(out, { text: 'ok', exitCode: 0 });
  assert.deepEqual(got, [{ prompt: 'p', systemPrompt: 's', model: 'm2', noGit: true }]);
});

test('adapterOptions(request), or the adapter\'s own input, is what the adapter got, for every pinned step request (callers that build requests)', async () => {
  const { makeRequest } = await import('../src/core/harness/request.mjs');
  const dir = join(OPTION_DIR, 'request');
  let n = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const requests = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const adapters = JSON.parse(readFileSync(join(OPTION_DIR, 'adapter', f), 'utf8'));
    requests.forEach((r, i) => {
      const a = adapters[i];
      if (!a || a.engine === 'mock') return;
      const engine = getEngine(a.engine);
      const reads = engine.reads;
      const got = plain(engine.input ? engine.input(makeRequest(r), {})
        : adapterOptions(makeRequest(r), { adapterName: a.engine, defaultBin: 'claude', ...(reads ? { reads } : {}) }));
      if (r.workspace?.cwd === undefined) got.cwd = a.opts.cwd;
      assert.deepEqual(got, a.opts, `${f}#${i}`);
      n += 1;
    });
  }
  assert.ok(n >= 90, `${n} pinned requests`);
});

test('no adapter but Claude Code reads Claude Code\'s own options; every other one reads worca\'s rules and access', async () => {
  const { listEngines } = await import('../src/core/engines/index.mjs');
  const CLAUDE_OWN = ['permissionRules', 'permissionMode', 'settingSources', 'disableSlashCommands', 'extraSettings', 'includePartialMessages',
    'tools', 'disallowedTools', 'strictMcpConfig', 'mcpServerGrants', 'pluginDirs', 'readGuard', 'writeGuard', 'noSessionPersistence',
    'rawEvents', 'agentsViaFile', 'mainThreadGuard', 'forwardSubagentText', 'memoryLoadLog', 'maxBudgetUsd', 'argvInlineLimit'];
  for (const e of listEngines().filter((x) => x.name !== 'claude' && x.name !== 'mock')) {
    assert.deepEqual(e.reads.filter((k) => CLAUDE_OWN.includes(k) || k === 'sandbox' || k === 'askLockdown'), [], e.name);
    assert.ok(e.reads.includes('access'), `${e.name} reads worca's access`);
    if (e.name !== 'goose') assert.ok(e.reads.includes('rules'), `${e.name} reads worca's rules`);
  }
});
