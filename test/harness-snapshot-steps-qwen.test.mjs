// test/harness-snapshot-steps-qwen.test.mjs — snapshot cases (test/helpers/step-snapshots.mjs) for qwen.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-steps-qwen.test.mjs
import { after, afterEach } from 'node:test';
import { defineStepSnapshots } from './helpers/step-snapshots.mjs';

defineStepSnapshots(['qwen'], { after, afterEach });
