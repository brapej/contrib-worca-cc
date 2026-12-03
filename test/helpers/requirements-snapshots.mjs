// test/helpers/requirements-snapshots.mjs — what the harness CLI receives for a Requirements helper call
// (helper-call/index.mjs through requirements/interview.mjs callModel): on Claude Code each interview call kind
// (a repo look, a round, a guarded file read), and on every other Requirements harness the profiles it can run
// (none: text only; repo: a look through worca's files server). Readiness is handed in, so the pin does not depend on
// which CLIs this machine has signed in.
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-requirements-*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './temp-home.mjs';
import { runStep } from '../../src/core/harness/run-step.mjs';
import { withRequest } from '../../src/core/harness/request.mjs';
import { callModel } from '../../src/core/requirements/interview.mjs';
import { capabilities } from '../../src/core/helper-call/profiles.mjs';
import { tapRunner } from './spawn-snapshot.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

/**
 * Register the Requirements cases of `harnesses` on the calling test file. A few harnesses per file keeps each file
 * inside the suite guard's time budget (tools/suite-guard.mjs).
 * @param {string[]} harnesses
 * @param {{after:Function, afterEach:Function}} hooks
 */
export function defineRequirementsSnapshots(harnesses, { after, afterEach }) {
  useTempHome(after);
  const scratch = [];
  const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
  after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

  const fakeDir = tmp('worca-hsnap-req-fake-');
  const repoDir = tmp('worca-hsnap-req-repo-');
  const scratchBase = tmp('worca-hsnap-req-scratch-');
  const cleanEnv = snapshotEnv(afterEach);

  const CLAUDE = { make: (d) => fakeClaude(d), model: 'sonnet',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: r.files }; } };
  const REQ_HARNESSES = ['codex', 'copilot', 'gemini', 'goose', 'opencode', 'qwen'];

  /** The test's deps for callModel: the fake's bin, every harness ready, worca's files server under the case's scratch. */
  const depsFor = (bin, scratchDir) => ({
    runStepImpl: (r) => runStep(withRequest(r, { bin })),
    gate: async () => null,
    engines: () => ['claude', ...REQ_HARNESSES],
    scratch: () => scratchDir,
    userSignIn: () => false,
    ratesFor: () => null,
  });

  const CLAUDE_CASES = {
    'req-look': { kind: 'look' },
    'req-round': { kind: 'round' },
    'req-file-read': { kind: 'round', file: true },
  };

  for (const [name, c] of Object.entries(harnesses.includes('claude') ? CLAUDE_CASES : {})) {
    test(`claude: ${name}`, POSIX, async () => {
      cleanEnv();
      const dir = caseDir(fakeDir, `claude-${name}`);
      const fake = CLAUDE.make(dir);
      const sc = caseDir(scratchBase, `claude-${name}`);
      const doc = join(sc, 'brief.md');
      writeFileSync(doc, '# brief');
      const extra = c.file ? { readGuard: doc, permissionRules: { deny: ['Bash', 'Write'] }, noSessionPersistence: true, tools: ['Read'], allowedTools: [`Read(${doc})`] } : {};
      const tap = await tapRunner(() => callModel(depsFor(fake.bin, sc), { kind: c.kind, cwd: repoDir, prompt: 'What does this repo do?', model: CLAUDE.model, timeoutMs: 60_000, ...extra }));
      const rec = CLAUDE.read(fake);
      assert.ok(rec, `claude ${name}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
      assertCase({ harness: 'claude', name, rec, tap, scrub: caseScrubber([[sc, '<SCRATCH_DIR>'], [repoDir, '<REPO_DIR>'], [dir, '<FAKE_DIR>']]), leaks: scratch });
    });
  }

  for (const harness of REQ_HARNESSES.filter((x) => harnesses.includes(x))) {
    const h = HARNESS_FAKES[harness];
    for (const profile of ['none', 'repo']) {
      if (profile === 'repo' && !capabilities(harness).repo) continue;
      const name = `req-${profile}`;
      test(`${harness}: ${name}`, POSIX, async () => {
        cleanEnv();
        const dir = caseDir(fakeDir, `${harness}-${name}`);
        const fake = h.make(dir);
        const sc = caseDir(scratchBase, `${harness}-${name}`);
        mkdirSync(sc, { recursive: true });
        const tap = await tapRunner(() => callModel(depsFor(fake.bin, sc), { kind: profile === 'repo' ? 'look' : 'round', profile, cwd: repoDir, prompt: 'What does this repo do?', model: h.model, timeoutMs: 60_000, engine: harness }));
        const rec = h.read(fake);
        assert.ok(rec, `${harness} ${name}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
        assertCase({ harness, name, rec, tap, scrub: caseScrubber([[sc, '<SCRATCH_DIR>'], [repoDir, '<REPO_DIR>'], [dir, '<FAKE_DIR>']]), leaks: scratch });
      });
    }
  }
}
