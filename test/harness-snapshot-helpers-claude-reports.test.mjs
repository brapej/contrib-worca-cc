// test/harness-snapshot-helpers-claude-reports.test.mjs — helper-job snapshot cases (test/helpers/helper-snapshots.mjs) on
// claude: the title, the overview, the PR description, triage and the classifier.
// Regenerate after a DELIBERATE change: UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-helpers-claude-reports.test.mjs
import { after, afterEach } from 'node:test';
import { defineHelperSnapshots } from './helpers/helper-snapshots.mjs';

defineHelperSnapshots(['claude'], { after, afterEach }, { jobs: ['title', 'overview', 'pr-description', 'triage', 'classifier'] });
