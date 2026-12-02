// test/harness-snapshot-helpers-copilot.test.mjs — the helper-job snapshot cases (test/helpers/helper-snapshots.mjs) on copilot.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-helpers-copilot.test.mjs
import { after, afterEach } from 'node:test';
import { defineHelperSnapshots } from './helpers/helper-snapshots.mjs';

defineHelperSnapshots(['copilot'], { after, afterEach });
