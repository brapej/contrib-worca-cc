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
import { helpersNote, renderEngineSection } from '../ui/public/engine-settings-view.mjs';
import { buildJobs } from '../ui/public/models/jobs-model.mjs';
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

test('the setting is a known POST key, so saving it does not clear the Worca root', async () => {
  const { SETTINGS_POST_KEYS } = await import('../src/core/settings.mjs');
  assert.ok(SETTINGS_POST_KEYS.includes('helperHarness'), 'the key is registered beside its setter (the root-clearing guard reads this list)');
});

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

test('the note of a harness with no helper jobs names the stored helper harness', () => {
  assert.match(helpersNote('cursor'), /^Cursor runs its helper jobs \(.*\) on Claude\. Pick them under Claude Code\.$/);
  assert.equal(helpersNote('cursor', 'claude'), helpersNote('cursor'));
  assert.match(helpersNote('cursor', 'codex'), /on OpenAI Codex\. Pick them under OpenAI Codex\.$/);
  assert.match(helpersNote('gemini', 'copilot'), /on GitHub Copilot, on its default model\.$/, 'Copilot has no helper pickers to point at');
  assert.match(helpersNote('copilot', 'codex'), /^Copilot runs its helper jobs .* on its own default model\.$/);
  const jobs = buildJobs({ settings: { helperHarness: 'codex' }, steps: [], catalog: [], engines: [], locks: [], flags: {}, testable: new Set() }, {}, { engine: 'cursor', showAll: {}, revealed: new Set() });
  assert.match(jobs.sections.find((s) => s.key === 'helpers').note, /on OpenAI Codex\./);
  const { window } = new JSDOM('<!doctype html><div id="h"></div>');
  const host = window.document.getElementById('h');
  renderEngineSection(host, { level: 'user', roles: [], catalog: [], fields: {}, helperHarness: 'codex' });
  assert.match(host.querySelector('.engine-card[data-engine="gemini"] .engine-helpers .engine-slot-rest').textContent, /on OpenAI Codex\./);
  window.close();
});
