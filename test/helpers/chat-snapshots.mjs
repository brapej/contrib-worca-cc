// test/helpers/chat-snapshots.mjs — what each harness CLI receives for a locked-down chat turn (Ask Worca on a
// harness other than Claude Code): chatRequest -> runStep -> the adapter, against each harness's fake CLI.
// A fresh turn and a resumed turn on each chat harness. Claude Code's chat turn is pinned by
// test/claude-argv-snapshot.test.mjs (ask-turn).
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-chat-*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './temp-home.mjs';
import { chatRequest } from '../../src/core/ask/chat-request.mjs';
import { withRequest } from '../../src/core/harness/request.mjs';
import { runStep } from '../../src/core/harness/run-step.mjs';
import { tapRunner } from './spawn-snapshot.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

/**
 * Register the chat turn cases of `harnesses` on the calling test file. A few harnesses per file keeps each file inside the
 * suite guard's time budget (tools/suite-guard.mjs).
 * @param {string[]} harnesses
 * @param {{after:Function, afterEach:Function}} hooks
 */
export function defineChatSnapshots(harnesses, { after, afterEach }) {
  useTempHome(after);
  const scratch = [];
  const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
  after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

  const fakeDir = tmp('worca-hsnap-chat-fake-');
  const cleanEnv = snapshotEnv(afterEach);

  const CHAT_HARNESSES = ['codex', 'copilot', 'gemini', 'goose', 'opencode', 'qwen'];

  for (const harness of harnesses.filter((x) => CHAT_HARNESSES.includes(x))) {
    const h = HARNESS_FAKES[harness];
    for (const resumed of [false, true]) {
      const name = resumed ? 'chat-resume' : 'chat';
      test(`${harness}: ${name} turn`, POSIX, async () => {
        cleanEnv();
        const dir = caseDir(fakeDir, `${harness}-${name}`);
        const fake = h.make(dir);
        const scratchDir = tmp('worca-hsnap-ask-');
        const mcpConfigPath = join(scratchDir, 'mcp-msg1.json');
        writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { worca: { command: process.execPath, args: ['/abs/mcp-stdio.mjs'], env: { WORCA_ASK_THREAD: 'ask_0123abcd' } } } }));
        const request = chatRequest({
          engine: harness,
          thread: { id: 'ask_0123abcd', ...(resumed ? { sessionId: h.resume } : {}) },
          turn: { prompt: 'How many runs failed today?', systemPrompt: 'ASK SYSTEM', model: h.model, effort: 'medium' },
          limits: { maxTurns: 12, maxBudgetUsd: 0.5 },
          mcpConfigPath, scratchDir, env: {},
        });
        const tap = await tapRunner(() => runStep(withRequest(request, { bin: fake.bin })));
        const rec = h.read(fake);
        assert.ok(rec, `${harness} ${name}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
        const scrub = caseScrubber([[scratchDir, '<ASK_SCRATCH>'], [dir, '<FAKE_DIR>']]);
        assertCase({ harness, name, rec, tap, scrub, leaks: scratch });
      });
    }
  }
}
