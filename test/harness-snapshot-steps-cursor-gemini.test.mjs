// test/harness-snapshot-steps-cursor-gemini.test.mjs — snapshot cases (test/helpers/step-snapshots.mjs) for cursor, gemini.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-steps-cursor-gemini.test.mjs
import { after, afterEach } from 'node:test';
import { defineStepSnapshots } from './helpers/step-snapshots.mjs';

defineStepSnapshots(['cursor', 'gemini'], { after, afterEach });
