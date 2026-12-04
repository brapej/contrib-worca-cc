// test/harness-legacy-roundtrip.test.mjs — the old-options helper (test/helpers/legacy-request.mjs, legacy-runner.mjs)
// and each adapter's own input from the step requests the snapshot net pinned (test/fixtures/option-snapshots): exactly
// what its run got before the contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEGACY_OPTION_KEYS } from './helpers/legacy-request.mjs';
import { OPTION_DIR, plainOptions } from './helpers/spawn-snapshot.mjs';
import { getEngine } from '../src/core/engines/index.mjs';

const plain = (o) => plainOptions(o, (s) => s);

test('the old options: 63 keys, and one the runner never read throws', async () => {
  const { runLegacy, legacyRequest } = await import('./helpers/legacy-runner.mjs');
  assert.equal(LEGACY_OPTION_KEYS.length, 63);
  await assert.rejects(runLegacy({ mock: true, prompt: 'p', notAnOption: 1 }), /requestFromLegacy: unknown option "notAnOption"/);
  assert.throws(() => legacyRequest({ prompt: 'p', notAnOption: 1, alsoNot: 2 }), /requestFromLegacy: unknown options "notAnOption", "alsoNot"/);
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
  assert.deepEqual(seen.map(([k]) => k), ['request']);
  assert.equal(seen[0][1].task.prompt, 'hello');
  assert.equal(seen[0][1].model.id, 'm1');

  const got = [];
  const runner = asLegacyRunner((o) => { got.push(o); return { text: 'ok', exitCode: 0 }; });
  const out = runner(makeRequest({ task: { prompt: 'p', instructions: 's' }, model: { id: 'm2' }, workspace: { git: false } }));
  assert.deepEqual(out, { text: 'ok', exitCode: 0 });
  assert.deepEqual(got, [{ prompt: 'p', systemPrompt: 's', model: 'm2', noGit: true }]);
});

test('the adapter\'s own input is what the adapter got, for every pinned step request (callers that build requests)', async () => {
  const { makeRequest } = await import('../src/core/harness/request.mjs');
  const dir = join(OPTION_DIR, 'request');
  let n = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const requests = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const adapters = JSON.parse(readFileSync(join(OPTION_DIR, 'adapter', f), 'utf8'));
    requests.forEach((r, i) => {
      const a = adapters[i];
      if (!a || a.engine === 'mock') return;
      const got = plain(getEngine(a.engine).input(makeRequest(r), {}));
      if (r.workspace?.cwd === undefined) got.cwd = a.opts.cwd;
      assert.deepEqual(got, a.opts, `${f}#${i}`);
      n += 1;
    });
  }
  assert.ok(n >= 90, `${n} pinned requests`);
});

test('no adapter but Claude Code reads Claude Code\'s own options; every other one reads worca\'s rules and access', async () => {
  const { listEngines } = await import('../src/core/engines/index.mjs');
  const { makeRequest } = await import('../src/core/harness/request.mjs');
  const CLAUDE_OWN = ['permissionRules', 'permissionMode', 'settingSources', 'disableSlashCommands', 'extraSettings', 'includePartialMessages',
    'tools', 'disallowedTools', 'strictMcpConfig', 'mcpServerGrants', 'pluginDirs', 'readGuard', 'writeGuard', 'noSessionPersistence',
    'rawEvents', 'agentsViaFile', 'mainThreadGuard', 'forwardSubagentText', 'memoryLoadLog', 'maxBudgetUsd', 'argvInlineLimit'];
  for (const e of listEngines().filter((x) => x.name !== 'claude' && x.name !== 'mock')) {
    // Every key an input holds is there, set or not: the input of an empty request names them all.
    const keys = Object.keys(e.input(makeRequest({}), {}));
    assert.deepEqual(keys.filter((k) => CLAUDE_OWN.includes(k) || k === 'sandbox' || k === 'askLockdown'), [], e.name);
    assert.ok(keys.includes('access'), `${e.name} reads worca's access`);
    if (e.name !== 'goose') assert.ok(keys.includes('rules'), `${e.name} reads worca's rules`);
  }
});
