// test/harness-snapshot-session.test.mjs — what the harness CLI receives for a session group's turn: a host turn
// (`subagents`: the main agent dispatches the member as a sub-agent, Claude Code only) and a shared turn (`shared`: the
// member's own spawn in one conversation, on the run's harness), through createSessionHosts with the production
// transport (defaultTransport -> runStep -> the adapter) against fake CLIs. The fake answers no dispatch, so a host
// turn ends in a session-host error after the spawn: only what was spawned is pinned.
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-session.test.mjs
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { createSessionHosts } from '../src/core/session-host.mjs';
import { spec, decisions, fakePort, member, SID } from './helpers/session-host-fakes.mjs';
import { tapRunner } from './helpers/spawn-snapshot.mjs';
import { legacyRequest } from './helpers/legacy-runner.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './helpers/harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

useTempHome(after);

const scratch = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

const fakeDir = tmp('worca-hsnap-sess-fake-');
const workDir = tmp('worca-hsnap-sess-work-');
const cleanEnv = snapshotEnv(afterEach);

const CLAUDE = { make: (d) => fakeClaude(d), model: 'claude-sonnet-4-5',
  read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: r.files }; } };

const CASES = {
  'claude:session-host-turn': { harness: 'claude', h: CLAUDE, mode: 'subagents' },
  'claude:session-shared-turn': { harness: 'claude', h: CLAUDE, mode: 'shared' },
  'codex:session-shared-turn': { harness: 'codex', h: HARNESS_FAKES.codex, mode: 'shared' },
};

for (const [label, c] of Object.entries(CASES)) {
  const name = label.split(':')[1];
  test(`${c.harness}: ${name}`, POSIX, async () => {
    cleanEnv({ WORCA_FLAGS: 'sessionGroups' });
    const dir = caseDir(fakeDir, `${c.harness}-${name}`);
    const fake = c.h.make(dir);
    const port = fakePort({ mock: false });
    port.engine = c.harness;
    const reason = c.mode === 'shared' ? 'chosen in the session settings' : 'ok';
    const host = createSessionHosts({ specs: [spec(['n_a', 'n_b'], { mode: c.mode })], decisions: decisions(c.mode, { requested: c.mode, reason }), port }).hosts.get(SID);
    const opts = { cwd: workDir, systemPrompt: 'SYS', prompt: 'TASK', allowedTools: ['Read', 'Edit'], model: c.h.model, effort: 'high',
      signal: new AbortController().signal, onEvent: () => {}, engine: c.harness, bin: fake.bin, mock: false, permissionMode: 'acceptEdits' };
    const tap = await tapRunner(() => host.run(legacyRequest(opts), member('n_a')));
    const rec = c.h.read(fake);
    assert.ok(rec, `${label}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
    assertCase({ harness: c.harness, name, rec, tap, scrub: caseScrubber([[workDir, '<WORK_DIR>'], [dir, '<FAKE_DIR>'], [port.pipelineDir, '<PIPELINE_DIR>']]), leaks: scratch });
  });
}
