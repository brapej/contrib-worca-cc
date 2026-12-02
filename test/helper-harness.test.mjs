// test/helper-harness.test.mjs — the harness a run's helper jobs run on (harness contract step 10): the run's own when it
// runs helper jobs itself, else the `helperHarness` setting (default Claude Code), which may name only a harness that
// runs helper jobs; the setting saves through POST /api/settings and shows on Models › Jobs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useTempHome } from './helpers/temp-home.mjs';
import { helperEngineFor, helperHarnessFor, HELPER_HARNESSES } from '../src/core/model-env.mjs';
import { helperHarness, setHelperHarness, helperHarnessProblem } from '../src/core/settings.mjs';
import { renderJobs } from '../ui/public/models/jobs-view.mjs';
import { withGw } from './helpers/with-env.mjs';

useTempHome(after);

test('a run\'s helper jobs: its own harness when it runs them, else the setting, else Claude Code', () => {
  assert.deepEqual(HELPER_HARNESSES, ['claude', 'codex', 'copilot']);
  assert.equal(helperHarnessFor, helperEngineFor);
  assert.equal(helperEngineFor('codex'), 'codex');
  assert.equal(helperEngineFor('cursor'), 'claude', 'the default keeps today\'s behaviour');
  assert.equal(helperEngineFor('cursor', 'codex'), 'codex');
  assert.equal(helperEngineFor('gemini', 'copilot'), 'copilot');
  assert.equal(helperEngineFor('codex', 'copilot'), 'codex', 'a harness that runs helper jobs keeps them');
  assert.equal(helperEngineFor('goose', 'opencode'), 'claude', 'a setting that runs no helper jobs falls back');
});

test('the setting: unset is Claude Code; only a harness that runs helper jobs; null clears it', () => withGw(async () => {
  assert.equal(helperHarness(), 'claude');
  assert.equal(helperHarnessProblem('codex'), null);
  assert.match(helperHarnessProblem('gemini'), /helperHarness must be one of claude, codex, copilot/);
  await assert.rejects(setHelperHarness('cursor'), /must be one of/);
  assert.deepEqual(await setHelperHarness('copilot'), { helperHarness: 'copilot' });
  assert.equal(helperHarness(), 'copilot');
  assert.deepEqual(await setHelperHarness(null), { helperHarness: 'claude' });
}));

test('Models › Jobs draws the helper harness line with the picked harness', () => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const vm = { engine: 'claude', defaultEngine: 'claude', roles: [], sections: [], dirty: false };
  const root = renderJobs(vm, { doc: window.document, engines: [], locks: [],
    helper: { value: 'codex', options: ['claude', 'codex', 'copilot'], labels: { claude: 'Claude Code', codex: 'OpenAI Codex', copilot: 'GitHub Copilot' } } });
  const select = root.querySelector('select.mdl-helper-harness');
  assert.ok(select);
  assert.deepEqual([...select.options].map((o) => [o.value, o.textContent]), [['claude', 'Claude Code'], ['codex', 'OpenAI Codex'], ['copilot', 'GitHub Copilot']]);
  assert.equal(select.value, 'codex');
  assert.equal(root.querySelector('label.mdl-helper-label').htmlFor, select.id);
  assert.equal(renderJobs(vm, { doc: window.document }).querySelector('.mdl-helper-line'), null, 'no line without the setting');
  window.close();
});
