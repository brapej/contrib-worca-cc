// test/helpers/legacy-views.mjs — the step requests production builds, read back as the runner's old options (the 63
// keys runClaude took), for tests that assert on the old shape. Each view is its builder's request through
// legacyOptionsOf (test/helpers/legacy-runner.mjs); keys whose value is undefined are left out.
//   runOpts(ctx, args)                        phases.mjs stepRequest: a pipeline step
//   designSpawnOptions(ctx)                   design/spawn-options.mjs designSpawnRequest: a Design agent
//   buildAskSpawnOptions(o)                   ask/spawn.mjs askRequestParts: a chat turn
//   interviewCallOptions(kind, args, opts)    requirements/interview.mjs interviewCallRequest: an interview call
//   launchOptions(o)                          helper-call/profiles.mjs launchRequest: a helper call off Claude
import { legacyOptionsOf } from './legacy-runner.mjs';
import { makeRequest } from '../../src/core/harness/request.mjs';
import { stepRequest } from '../../src/core/phases.mjs';
import { designSpawnRequest } from '../../src/core/design/spawn-options.mjs';
import { askRequestParts } from '../../src/core/ask/spawn.mjs';
import { interviewCallRequest } from '../../src/core/requirements/interview.mjs';
import { launchRequest } from '../../src/core/helper-call/profiles.mjs';

export const runOpts = (ctx, args) => legacyOptionsOf(stepRequest(ctx, args));
export const designSpawnOptions = (ctx) => legacyOptionsOf(designSpawnRequest(ctx));
export const buildAskSpawnOptions = (o = {}) => legacyOptionsOf(makeRequest(askRequestParts(o)));
export const interviewCallOptions = (kind, args = {}, opts = {}) => legacyOptionsOf(interviewCallRequest(kind, args, opts));
export const launchOptions = (o) => legacyOptionsOf(launchRequest(o));
