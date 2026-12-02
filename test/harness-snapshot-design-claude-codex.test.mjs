// test/harness-snapshot-design-claude-codex.test.mjs — snapshot cases (test/helpers/design-snapshots.mjs) for claude, codex.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-design-claude-codex.test.mjs
import { after, afterEach } from 'node:test';
import { defineDesignSnapshots } from './helpers/design-snapshots.mjs';

defineDesignSnapshots(['claude', 'codex'], { after, afterEach });
