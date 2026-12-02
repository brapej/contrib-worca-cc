// test/harness-snapshot-chat-codex-copilot-gemini.test.mjs — snapshot cases (test/helpers/chat-snapshots.mjs) for codex, copilot, gemini.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-chat-codex-copilot-gemini.test.mjs
import { after, afterEach } from 'node:test';
import { defineChatSnapshots } from './helpers/chat-snapshots.mjs';

defineChatSnapshots(['codex', 'copilot', 'gemini'], { after, afterEach });
