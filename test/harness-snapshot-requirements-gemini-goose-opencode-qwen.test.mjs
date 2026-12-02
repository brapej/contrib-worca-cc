// test/harness-snapshot-requirements-gemini-goose-opencode-qwen.test.mjs — snapshot cases (test/helpers/requirements-snapshots.mjs) for gemini, goose, opencode, qwen.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-requirements-gemini-goose-opencode-qwen.test.mjs
import { after, afterEach } from 'node:test';
import { defineRequirementsSnapshots } from './helpers/requirements-snapshots.mjs';

defineRequirementsSnapshots(['gemini', 'goose', 'opencode', 'qwen'], { after, afterEach });
