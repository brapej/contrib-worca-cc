// test/harness-snapshot-helpers-claude-tools.test.mjs — helper-job snapshot cases (test/helpers/helper-snapshots.mjs) on
// claude: the night decider, pinpoint, the model test and agent generation.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-helpers-claude-tools.test.mjs
import { after, afterEach } from 'node:test';
import { defineHelperSnapshots } from './helpers/helper-snapshots.mjs';

defineHelperSnapshots(['claude'], { after, afterEach }, { jobs: ['night-review', 'pinpoint', 'model-test', 'agent-gen'] });
