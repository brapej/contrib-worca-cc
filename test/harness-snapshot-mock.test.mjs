// test/harness-snapshot-mock.test.mjs — the runner's mock path, pinned before the harness contract rewrites it: what a
// mock spawn records (mockSpawnLog: engine, sandbox, model, a remote sandbox and a resume) and the options the mock
// engine's `run` gets, for a pipeline step on Claude Code and on Codex, a read-only helper call, and a remote mock spawn
// (execEnv.runInProcess). Nothing is spawned.
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-mock.test.mjs
import { test, after, afterEach } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { runLegacy } from './helpers/legacy-runner.mjs';
import { mockSpawnLog } from '../src/core/engines/mock.mjs';
import { OPTION_DIR, assertFixture, plainOptions, tapRunner } from './helpers/spawn-snapshot.mjs';
import { snapshotEnv, caseScrubber } from './helpers/harness-fakes.mjs';

useTempHome(after);

const scratch = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
const cwd = tmp('worca-hsnap-mock-');
const cleanEnv = snapshotEnv(afterEach);

/** A remote execution environment as far as the runner's mock path reads it. */
const remoteEnv = () => ({ remote: true, title: 'E2B', sandboxId: 'sbx-1', runInProcess: (fn, opts) => fn(opts) });

const CASES = {
  'mock-step-claude': { prompt: 'MOCK_ROLE: generic-producer\nTASK', systemPrompt: 'SYS', model: 'sonnet', allowedTools: ['Read', 'Edit'], permissionMode: 'acceptEdits', resumeSessionId: 'sess-1', workspaceWriteTargets: ['/abs/member'] },
  'mock-step-codex': { engine: 'codex', prompt: 'MOCK_ROLE: generic-producer\nTASK', systemPrompt: 'SYS', model: 'gpt-5.5', effort: 'high', writableDirs: ['/abs/out'] },
  'mock-helper-readonly': { engine: 'copilot', sandbox: 'read-only', prompt: 'TITLE', systemPrompt: 'SYS', allowedTools: [] },
  'mock-step-remote': { engine: 'claude', prompt: 'MOCK_ROLE: generic-producer\nTASK', systemPrompt: 'SYS', model: 'sonnet', resumeSessionId: 'sess-2', remote: true },
};

for (const [name, c] of Object.entries(CASES)) {
  test(`mock path: ${name}`, async () => {
    cleanEnv({ WORCA_MOCK: '1' });
    const { remote, ...opts } = c;
    const before = mockSpawnLog.length;
    const tap = await tapRunner(() => runLegacy({ cwd, mock: true, ...opts, ...(remote ? { execEnv: remoteEnv() } : {}) }));
    const scrub = caseScrubber([[cwd, '<CWD>']]);
    // What the mock records and runs (must not change while callers move), and what the caller and runStep handed it.
    assertFixture(join(OPTION_DIR, 'mock', `${name}.json`), {
      spawnLog: mockSpawnLog.slice(before),
      adapter: tap.adapter.map((a) => ({ engine: a.engine, opts: plainOptions(a.opts, scrub) })),
    }, scratch);
    assertFixture(join(OPTION_DIR, 'mock-caller', `${name}.json`), {
      caller: tap.caller.map((o) => plainOptions(o, scrub)),
      requests: tap.requests.map((r) => plainOptions(r, scrub)),
    }, scratch, { kind: 'caller' });
  });
}
