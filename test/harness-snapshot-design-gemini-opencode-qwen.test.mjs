// test/harness-snapshot-design-gemini-opencode-qwen.test.mjs — snapshot cases (test/helpers/design-snapshots.mjs) for gemini, opencode, qwen.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-design-gemini-opencode-qwen.test.mjs
import { after, afterEach } from 'node:test';
import { defineDesignSnapshots } from './helpers/design-snapshots.mjs';

defineDesignSnapshots(['gemini', 'opencode', 'qwen'], { after, afterEach });
