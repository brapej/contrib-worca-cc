// test/helpers/design-snapshots.mjs — what the harness CLI receives for a Design agent: designSpawnRequest ->
// runStep -> the adapter, for the lead's plan pass and a section builder, on every harness Design runs on (Goose is
// refused: design/engines.mjs DESIGN_ENGINES).
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-design-*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './temp-home.mjs';
import { runStep } from '../../src/core/harness/run-step.mjs';
import { withRequest } from '../../src/core/harness/request.mjs';
import { designSpawnRequest } from '../../src/core/design/spawn-options.mjs';
import { designWorkDir, sectionDir } from '../../src/core/design/paths.mjs';
import { tapRunner } from './spawn-snapshot.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

/**
 * Register the Design agent cases of `harnesses` on the calling test file. A few harnesses per file keeps each file inside the
 * suite guard's time budget (tools/suite-guard.mjs).
 * @param {string[]} harnesses
 * @param {{after:Function, afterEach:Function}} hooks
 */
export function defineDesignSnapshots(harnesses, { after, afterEach }) {
  useTempHome(after);
  const scratch = [];
  const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
  after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

  const fakeDir = tmp('worca-hsnap-design-fake-');
  const projectDir = tmp('worca-hsnap-design-proj-');
  const cleanEnv = snapshotEnv(afterEach);

  const CLAUDE = { make: (d) => fakeClaude(d), model: 'sonnet',
    read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: r.files }; } };
  const DESIGN_HARNESSES = { claude: CLAUDE, codex: HARNESS_FAKES.codex, copilot: HARNESS_FAKES.copilot, cursor: HARNESS_FAKES.cursor,
    gemini: HARNESS_FAKES.gemini, opencode: HARNESS_FAKES.opencode, qwen: HARNESS_FAKES.qwen };

  const DESIGN_ID = 'd_0123456789ab';
  const ROLES = { 'design-lead-plan': { role: 'lead', stage: 'plan' }, 'design-builder': { role: 'builder', stage: 'first', sectionId: 'hero' } };

  for (const harness of harnesses) {
    const h = DESIGN_HARNESSES[harness];
    for (const [name, r] of Object.entries(ROLES)) {
      test(`${harness}: ${name}`, POSIX, async () => {
        cleanEnv();
        const dir = caseDir(fakeDir, `${harness}-${name}`);
        const fake = h.make(dir);
        mkdirSync(r.sectionId ? sectionDir(DESIGN_ID, r.sectionId) : designWorkDir(DESIGN_ID), { recursive: true });
        const request = designSpawnRequest({ ...r, engine: harness, kind: 'web', agentId: 'agent-1', buildId: 'build-1', designId: DESIGN_ID, projectDir,
          prompt: 'Design the landing page.', model: h.model, effort: 'medium', maxBudgetUsd: null, denyRules: ['Read(~/.ssh/**)'] });
        const tap = await tapRunner(() => runStep(withRequest(request, { bin: fake.bin })));
        const rec = h.read(fake);
        assert.ok(rec, `${harness} ${name}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
        assertCase({ harness, name, rec, tap, scrub: caseScrubber([[projectDir, '<PROJECT_DIR>'], [dir, '<FAKE_DIR>']]), leaks: scratch });
      });
    }
  }
}
