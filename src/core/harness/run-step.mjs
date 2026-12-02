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

/** Test seam (test/helpers/spawn-snapshot.mjs): `fn('caller', opts)` sees what a caller hands the runner (runClaude),
 *  `fn('adapter', engineName, opts)` what the adapter's `run` gets. Null in production. */
export const _spawnTap = { fn: null };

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
  const limits = request.workspace?.fileLimits || {};
  const writeGuard = request.extras?.claude?.writeGuard;
  // A8: the file-read guard is a Claude Code hook; another harness would run the read unguarded, so it never runs at all.
  if (limits.readOnly != null && harness !== 'claude') {
    throw new Error(`runClaude: readGuard needs the claude engine, not ${JSON.stringify(engineName)}`);
  }
  // Design: the write guard is a Claude Code hook too; another harness would write anywhere, so it never runs at all.
  if ((limits.writeOnly != null || writeGuard != null) && harness !== 'claude') {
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
  // The harness's own preparation before a real spawn (Claude Code: the cwd's committed `.mcp.json` approvals).
  const extraSettings = typeof engine.prepare === 'function' ? await engine.prepare(request) : undefined;
  const opts = adapterOptions(request, { adapterName: engine.name, defaultBin: DEFAULT_BIN, extraSettings });
  if (_spawnTap.fn) _spawnTap.fn('adapter', engine.name, opts);
  return engine.run(opts);
}
