// test/helpers/helper-snapshots.mjs — the helper-job cases of the harness snapshot net
// (test/harness-snapshot-helpers-*.test.mjs): what the harness CLI receives for each helper job — the title, the run
// overview, the PR description, PR comment triage, the Auto classifier, the night decider, pinpoint, the model test and
// agent generation — on Claude Code and on the harnesses that run helper jobs themselves (Codex, Copilot: model-env.mjs
// helperEngineFor), through the job's own builder and the real runner and adapter, against fake CLIs. The model each job
// picks is handed in (`pickModel`), so the pin does not depend on the Models page.
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-helpers-*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './temp-home.mjs';
import { seedPipeline } from './db-seed.mjs';
import { persistResults, persistDiffPatch } from '../../src/core/results.mjs';
import { runClaude } from '../../src/core/claude-runner.mjs';
import { runStep } from '../../src/core/harness/run-step.mjs';
import { withRequest } from '../../src/core/harness/request.mjs';
import { generateTitle } from '../../src/core/title.mjs';
import { generateOverview } from '../../src/core/overview-agent.mjs';
import { generatePrDescription } from '../../src/core/pr-description.mjs';
import { triagePrComment } from '../../src/core/pr-comment-triage.mjs';
import { classifyTask } from '../../src/core/auto/classify.mjs';
import { runNightAnalysis } from '../../src/core/night/analysis.mjs';
import { runPinpoint } from '../../src/core/pinpoint.mjs';
import { testModel } from '../../src/core/model-test.mjs';
import { createAgentGen, _testing as agentGenTesting } from '../../src/core/agent-gen.mjs';
import { tapRunner } from './spawn-snapshot.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

/** Claude Code beside the helper harnesses: its fake and how its record reads. */
const CLAUDE = { make: (d) => fakeClaude(d), model: 'sonnet',
  read: (f) => { const r = f.record(); return r && { args: r.args, stdin: r.stdin, cwd: r.cwd, env: r.env, files: r.files }; } };
const HELPER_HARNESSES = { claude: CLAUDE, codex: HARNESS_FAKES.codex, copilot: HARNESS_FAKES.copilot };

/**
 * Register the helper-job cases of `harnesses` (claude, codex, copilot) on the calling test file.
 * @param {string[]} harnesses
 * @param {{after:Function, afterEach:Function}} hooks
 * @param {{jobs?:string[]|null}} [o]  only these jobs (a harness's jobs split over two files)
 */
export function defineHelperSnapshots(harnesses, { after, afterEach }, { jobs = null } = {}) {
  const home = useTempHome(after);
  const scratch = [];
  const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
  after(() => { agentGenTesting.reset(); for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

  const fakeDir = tmp('worca-hsnap-help-fake-');
  const workDir = tmp('worca-hsnap-help-work-');
  const cleanEnv = snapshotEnv(afterEach);

  /** A runner that hands the fake CLI's path on, as a caller's own `bin` would: the step runner for a job that builds its
   *  request, runClaude for one that still hands it the older options. */
  const withBin = (bin) => (o) => runClaude({ ...o, bin });
  const stepWithBin = (bin) => (r) => runStep(withRequest(r, { bin }));
  const pickOf = (model) => async () => ({ model, effort: null, refusal: null });

  /** One finished run on `harness`, with a diff and results, for the overview and the PR description. */
  async function seededRun(harness) {
    const { id, dir, key } = await seedPipeline(join(workDir, `proj-${harness}`), { resumePoint: { claude: { engine: harness } } });
    mkdirSync(dir, { recursive: true });
    await persistResults(dir, { summary: { filesNew: 1 } });
    await persistDiffPatch(dir, 'diff --git a/x b/x\n+hi');
    return { id, dir, key };
  }

  const SHAPE = '{"steps":[]}';

  /** Each job: how it runs on `harness` with the fake at `bin`. */
  const JOBS = {
    title: ({ harness, bin, model }) => generateTitle('Add a README badge for the test status', {
      cwd: workDir, bin, mock: false, ...(harness === 'claude' ? { pick: { model, effort: null } } : { engine: harness, model }) }),
    overview: async ({ harness, bin, model }) => { const r = await seededRun(harness); return { result: await generateOverview(r.key, r.id, { force: true, runStepImpl: stepWithBin(bin), pickModel: pickOf(model) }), subs: [[r.dir, '<RUN_DIR>']] }; },
    'pr-description': async ({ harness, bin, model }) => { const r = await seededRun(harness); return { result: await generatePrDescription(r.key, r.id, { baseBranch: 'main', runStepImpl: stepWithBin(bin), pickModel: pickOf(model) }), subs: [[r.dir, '<RUN_DIR>']] }; },
    triage: ({ harness, bin, model }) => triagePrComment({ body: 'Please rename foo to bar.', author: 'octo', engine: harness, cwd: workDir, runStepImpl: stepWithBin(bin), pickModel: pickOf(model) }),
    classifier: ({ harness, bin, model }) => classifyTask({ taskText: 'Add a README badge', models: [], engine: harness === 'claude' ? undefined : harness, model, cwd: workDir, bin, maxAttempts: 1 }, { run: withBin(bin) }),
    'night-review': ({ harness, bin, model }) => runNightAnalysis({
      questions: [{ id: 'q1', text: 'Which?', options: ['a', 'b'], recommended: 'a' }], cwd: workDir, task: 'T', planPaths: [], memory: '', criteria: '', model, engine: harness, run: withBin(bin), bin }),
    pinpoint: ({ bin, model }) => runPinpoint({ action: 'explain', text: 'const x = 1;', path: 'a.js', question: 'why?' }, { cwd: join(workDir, 'pin'), model, run: stepWithBin(bin) }),
    'model-test': ({ harness, bin, model }) => testModel(model, { engine: harness, run: stepWithBin(bin), bin }),
    'agent-gen': async ({ bin, model }) => {
      agentGenTesting.setRunStep(stepWithBin(bin));
      try {
        const gen = createAgentGen({ key: 'snapAgent', description: 'A snapshot agent', scratchDir: join(workDir, 'agent-gen'), claude: { model, bin, mock: false } });
        await gen.run?.().catch(() => {});
      } finally { agentGenTesting.reset(); }
    },
  };

  /** Which jobs run where: pinpoint and agent generation are Claude Code's only. */
  const ON = { pinpoint: ['claude'], 'agent-gen': ['claude'] };

  for (const [job, run] of Object.entries(JOBS).filter(([j]) => !jobs || jobs.includes(j))) {
    for (const harness of harnesses) {
      const h = HELPER_HARNESSES[harness];
      if (ON[job] && !ON[job].includes(harness)) continue;
      test(`${harness}: ${job}`, POSIX, async () => {
        cleanEnv();
        const dir = caseDir(fakeDir, `${harness}-${job}`);
        const fake = h.make(dir);
        const tap = await tapRunner(() => run({ harness, bin: fake.bin, model: h.model }));
        const rec = h.read(fake);
        assert.ok(rec, `${harness} ${job}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
        const subs = (tap.result && tap.result.subs) || [];
        const scrub = caseScrubber([...subs, [workDir, '<WORK_DIR>'], [dir, '<FAKE_DIR>'], [home, '<TEST_HOME>']]);
        assertCase({ harness, name: `helper-${job}`, rec, tap, scrub, leaks: scratch });
      });
    }
  }
}
