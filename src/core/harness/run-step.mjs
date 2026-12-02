// src/core/harness/run-step.mjs — run one step request on its harness (the harness contract, C1). Takes over the body of
// runClaude: the harness checks a request must pass before anything starts, the offline mock, the harness's own
// preparation, then its adapter. Until each adapter reads the request itself, it gets the older options
// (harness/legacy.mjs adapterOptions), exactly as before.
import { envFlag } from '../model-env.mjs';
import { DEFAULT_BIN } from '../engines/claude.mjs';
import { getEngine } from '../engines/index.mjs';
import { recordMockSpawn } from '../engines/mock.mjs';
import { remoteEngineRefusal } from '../../shared/exec-env.mjs';
import { adapterOptions, mockOptions } from './legacy.mjs';
import { legacyFromAccess } from './access.mjs';
import { checkPlan } from './plan.mjs';

/** Test seam (test/helpers/spawn-snapshot.mjs): `fn('caller', opts)` sees what a caller hands the runner (runClaude),
 *  `fn('adapter', engineName, opts)` what the adapter's `run` gets. Null in production. */
export const _spawnTap = { fn: null };

/** The request fields whose drop a step says in the run log (dropped or held only in part), with their words. */
export const DROP_LOG_FIELDS = Object.freeze(['model.effort', 'delegation.agents', 'delegation.sharedInstructions', 'context.skills',
  'task.attachments', 'limits.spendUsd']);
const DROP_WORDS = Object.freeze({ 'model.effort': 'the effort', 'delegation.agents': 'the sub-agent definitions',
  'delegation.sharedInstructions': "the sub-agents' instructions", 'context.skills': 'the skills', 'task.attachments': 'the attached images',
  'limits.spendUsd': 'the spend cap' });

/** Whether a request runs on the offline mock: its own `test.mock`, or WORCA_MOCK / ORCH_MOCK. */
export function mockRequested(request) {
  if (request?.test?.mock) return true;
  return envFlag('WORCA_MOCK', 'ORCH_MOCK');
}

/**
 * Run one step. Resolves `{text, exitCode}` (and whatever else the adapter adds); rejects as the adapter does.
 * Order, unchanged from runClaude: a file limit on a harness other than Claude Code throws, an aborted signal throws,
 * a harness a remote environment cannot run is refused (before the mock, so a mock run is refused with the same
 * words), the mock runs offline, the harness prepares (Claude Code: the `.mcp.json` approvals), its adapter runs.
 * @param {Readonly<object>} request  harness/request.mjs
 */
export async function runStep(request) {
  const engineName = request.harness;
  const harness = engineName || 'claude';
  // The harness's plan (engines/<name>-plan.mjs): what it holds of this request. A file limit it cannot hold (the read
  // and write guards are Claude Code hooks; another harness would run the call unguarded) stops the step here.
  const planned = getEngine(harness);
  const answers = typeof planned?.plan === 'function' ? checkPlan(request, planned.plan(request, { remote: !!request.isolation?.where?.remote })) : [];
  const limits = request.workspace?.fileLimits || {};
  const writeGuard = request.extras?.claude?.writeGuard;
  const fileLimitRefused = answers.some((a) => a.field === 'workspace.fileLimits' && a.answer === 'refused') || (writeGuard != null && harness !== 'claude');
  if (fileLimitRefused && limits.readOnly != null) {
    throw new Error(`runClaude: readGuard needs the claude engine, not ${JSON.stringify(engineName)}`);
  }
  if (fileLimitRefused) {
    throw new Error(`runClaude: writeGuard needs the claude engine, not ${JSON.stringify(engineName)}`);
  }
  const signal = request.control?.signal;
  if (signal?.aborted) {
    const err = new Error('aborted');
    err.name = 'AbortError';
    throw err;
  }
  const execEnv = request.isolation?.where;
  // BEFORE the adapter lookup, so a mock run is gated with the same words.
  const engineRefusal = execEnv?.remote ? remoteEngineRefusal(execEnv.title || 'Remote', engineName) : null;
  if (engineRefusal) throw new Error(engineRefusal);
  const engine = getEngine(harness, { mock: mockRequested(request) });
  if (engine.name === 'mock') {
    const resume = request.session?.resume;
    recordMockSpawn({ engine: harness, sandbox: legacyFromAccess(request.access).sandbox, model: request.model?.id,
      ...(execEnv?.remote ? { execEnv: execEnv.sandboxId, ...(resume ? { resume } : {}) } : {}) });
    // The mock spawns nothing: it reads eight fields, the mock-only write targets among them. The instructions' mode
    // and the file limits are not among them: there is no system prompt to replace and no tool call to guard.
    const opts = mockOptions(request);
    if (_spawnTap.fn) _spawnTap.fn('adapter', engine.name, opts);
    return execEnv?.remote ? execEnv.runInProcess((o) => engine.run(o), opts) : engine.run(opts);
  }
  // A setting this step asked for that the harness drops or holds only in part is said in the run log, one line each:
  // only the fields of DROP_LOG_FIELDS (the runner sets the rest on every harness, whatever it is).
  const onEvent = request.observe?.onEvent;
  if (typeof onEvent === 'function') {
    for (const a of answers) {
      const field = a.field.replace(/\[\d+\]$/, '');
      if (!DROP_LOG_FIELDS.includes(field) || (a.answer !== 'dropped' && a.answer !== 'partly')) continue;
      try { onEvent({ type: 'stderr', stream: 'err', text: `[worca] ${harness}: ${DROP_WORDS[field]} ${a.answer === 'partly' ? 'only in part' : 'not held'}${a.how ? ` — ${a.how}` : ''}` }); } catch { /* a listener never fails the step */ }
    }
  }
  // The harness's own preparation before a real spawn (Claude Code: the cwd's committed `.mcp.json` approvals).
  const extraSettings = typeof engine.prepare === 'function' ? await engine.prepare(request) : undefined;
  const opts = adapterOptions(request, { adapterName: engine.name, defaultBin: DEFAULT_BIN, extraSettings });
  if (_spawnTap.fn) _spawnTap.fn('adapter', engine.name, opts);
  return engine.run(opts);
}
