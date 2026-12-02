// test/harness-snapshot-chat-goose-opencode-qwen.test.mjs — snapshot cases (test/helpers/chat-snapshots.mjs) for goose, opencode, qwen.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-chat-goose-opencode-qwen.test.mjs
import { after, afterEach } from 'node:test';
import { defineChatSnapshots } from './helpers/chat-snapshots.mjs';

defineChatSnapshots(['goose', 'opencode', 'qwen'], { after, afterEach });
