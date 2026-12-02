// test/harness-snapshot-design-copilot-cursor.test.mjs — snapshot cases (test/helpers/design-snapshots.mjs) for copilot, cursor.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-design-copilot-cursor.test.mjs
import { after, afterEach } from 'node:test';
import { defineDesignSnapshots } from './helpers/design-snapshots.mjs';

defineDesignSnapshots(['copilot', 'cursor'], { after, afterEach });
