// test/harness-snapshot-requirements-claude-codex-copilot.test.mjs — snapshot cases (test/helpers/requirements-snapshots.mjs) for claude, codex, copilot.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-requirements-claude-codex-copilot.test.mjs
import { after, afterEach } from 'node:test';
import { defineRequirementsSnapshots } from './helpers/requirements-snapshots.mjs';

defineRequirementsSnapshots(['claude', 'codex', 'copilot'], { after, afterEach });
