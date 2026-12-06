// src/core/harness/run-step.mjs — run one step request on its harness (the harness contract, C1): the harness checks a
// request must pass before anything starts, the offline mock, the harness's own preparation, then its adapter, which
// reads the request into its own input (its registry entry's `input`).
import { randomUUID } from 'node:crypto';
import { envFlag } from '../model-env.mjs';
import { getEngine } from '../engines/index.mjs';
import { recordMockSpawn } from '../engines/mock.mjs';
import { remoteEngineRefusal } from '../../shared/exec-env.mjs';
import { withRequest } from './request.mjs';
import { sandboxOf } from './access.mjs';
import { checkPlan } from './plan.mjs';
import { brokerEnabled } from '../broker-client.mjs';
import { defaultHarness, isDefaultHarness } from '../../shared/harness/index.mjs';

/** Test seam (test/helpers/spawn-snapshot.mjs): `fn('request', request)` sees each step request runStep gets,
 *  `fn('adapter', engineName, opts)` what the adapter's `run` gets. Null in production. */
export const _spawnTap = { fn: null };

/** The request fields whose drop a pipeline step says in its run log, with their words: only drops the run-start gate
 *  does not report once itself (its capability lines cover a harness with no effort, sub-agents or skills at all).
 *  `partlyOnly`: said only when held in part (Gemini's effort, which depends on the model). */
export const DROP_LOG_FIELDS = Object.freeze({
  'model.effort': { words: 'the effort', partlyOnly: true },
  'task.attachments': { words: 'the attached images' },
  'limits.spendUsd': { words: 'the spend cap' },
});

/** Whether a request runs on the offline mock: its own `test.mock`, or WORCA_MOCK / ORCH_MOCK. */
export function mockRequested(request) {
  if (request?.test?.mock) return true;
  return envFlag('WORCA_MOCK', 'ORCH_MOCK');
}

/**
 * Run one step. Resolves `{text, exitCode}` (and whatever else the adapter adds); rejects as the adapter does.
 * Order: a file limit on a harness other than Claude Code throws, an aborted signal throws,
 * a harness a remote environment cannot run is refused (before the mock, so a mock run is refused with the same
 * words), the mock runs offline, the harness prepares (Claude Code: the `.mcp.json` approvals), its adapter runs.
 * @param {Readonly<object>} request  harness/request.mjs
 * @param {{rawEvents?: boolean, agentsViaFile?: boolean}} [turn]  how a session host's turn runs on Claude Code (no request
 *   field): its raw stream-json envelopes, its sub-agent definitions in a file. Only a real adapter's run gets it.
 */
export async function runStep(request, turn = {}) {
  if (_spawnTap.fn) _spawnTap.fn('request', request);
  const engineName = request.harness;
  const harness = engineName || 'claude';
  // The harness's plan (engines/<name>-plan.mjs): what it holds of this request. A file limit it cannot hold (the read
  // and write guards are Claude Code hooks; another harness would run the call unguarded) stops the step here.
  const planned = getEngine(harness);
  const answers = typeof planned?.plan === 'function' ? checkPlan(request, planned.plan(request, { remote: !!request.isolation?.where?.remote })) : [];
  const limits = request.workspace?.fileLimits || {};
  const writeGuard = request.extras?.claude?.writeGuard;
  const fileLimitRefused = answers.some((a) => a.field === 'workspace.fileLimits' && a.answer === 'refused') || (writeGuard != null && !isDefaultHarness(harness));
  if (fileLimitRefused && limits.readOnly != null) {
    throw new Error(`runStep: readGuard needs the claude engine, not ${JSON.stringify(engineName)}`);
  }
  if (fileLimitRefused) {
    throw new Error(`runStep: writeGuard needs the claude engine, not ${JSON.stringify(engineName)}`);
  }
  const signal = request.control?.signal;
  if (signal?.aborted) {
    const err = new Error('aborted');
    err.name = 'AbortError';
    throw err;
  }
  // A setting a pipeline step asked for that the harness drops or holds only in part is said in its run log, one line
  // each (DROP_LOG_FIELDS). A pipeline step runs as the agent user and names no spawn kind (phases.mjs stepRequest); a chat
  // turn, a helper call or a Design agent says nothing here.
  const onEvent = request.observe?.onEvent;
  if (typeof onEvent === 'function' && request.isolation?.runAs === 'agent' && !request.billing?.kind) {
    for (const a of answers) {
      const d = DROP_LOG_FIELDS[a.field];
      if (!d || !(a.answer === 'partly' || (a.answer === 'dropped' && !d.partlyOnly))) continue;
      try { onEvent({ type: 'stderr', stream: 'err', text: `[worca] ${harness}: ${d.words} ${a.answer === 'partly' ? 'held only in part' : 'not held'}${a.how ? ` — ${a.how}` : ''}` }); } catch { /* a listener never fails the step */ }
    }
  }
  const execEnv = request.isolation?.where;
  // BEFORE the adapter lookup, so a mock run is gated with the same words.
  const engineRefusal = execEnv?.remote ? remoteEngineRefusal(execEnv.title || 'Remote', engineName) : null;
  if (engineRefusal) throw new Error(engineRefusal);
  const engine = getEngine(harness, { mock: mockRequested(request) });
  if (engine.name === 'mock') {
    const resume = request.session?.resume;
    recordMockSpawn({ engine: harness, sandbox: sandboxOf(request.access), model: request.model?.id,
      ...(execEnv?.remote ? { execEnv: execEnv.sandboxId, ...(resume ? { resume } : {}) } : {}) });
    // The mock spawns nothing: it reads eight fields (engines/mock.mjs mockInput), the mock-only write targets among them.
    const opts = engine.input(request);
    if (_spawnTap.fn) _spawnTap.fn('adapter', engine.name, opts);
    return execEnv?.remote ? execEnv.runInProcess((o) => engine.run(o), opts) : engine.run(opts);
  }
  // The harness's own preparation before a real spawn (Claude Code: the cwd's committed `.mcp.json` approvals).
  const extraSettings = typeof engine.prepare === 'function' ? await engine.prepare(request) : undefined;
  // A connection the caller named and did not resolve itself: the adapter connects it (harness/connection.mjs). Claude
  // Code takes it as its model env; another adapter reads `connected` (what points its CLI at the endpoint).
  // `connection.tag`: the spawn's own gateway tag (the step's execution, as Claude Code's model env names it); a run's id
  // otherwise, which other spawns may share.
  const connection = request.model?.connection;
  let step = request;
  let connected;
  let done = () => {};
  if (connection && request.model?.env === undefined && typeof engine.connect === 'function') {
    // Loaded here: the connection and broker modules read the catalog (config.mjs), which must not load with the runner.
    const [{ connectionRefusal }, { brokeredConnection }] = await Promise.all([import('./connection.mjs'), import('./broker-route.mjs')]);
    // A connection the harness was not checked on stops here (a gateway front a live run has not passed: harness facts).
    const refusal = connectionRefusal(connection, request.harness || defaultHarness());
    if (refusal) throw Object.assign(new Error(refusal), { errorClass: 'config' });
    // A spawn Worca meters at the gateway gets a meter key of its own after the tag (two runs of one workflow share the
    // execution id, and each must count only its own calls): `<tag>#<spawn>`; the gateway counts calls under the tag.
    const { METER_SEP } = await import('../bridge/telemetry.mjs');
    const meterKey = connection.tag && !engine.ownsGatewayRoute ? `${connection.tag}${METER_SEP}${randomUUID().slice(0, 8)}` : null;
    const tag = meterKey ?? connection.tag ?? request.billing?.runId;
    connected = (await engine.connect(connection, { tag })) || {};
    // Claude Code reads what it connected as its model env (engines/claude.mjs claudeInput) and routes a gateway itself
    // (its registry entry's `ownsGatewayRoute`); every other adapter's route and meter are set here.
    if (!engine.ownsGatewayRoute) {
      const gateway = connection.kind === 'endpoint' && connection.via === 'gateway' && Object.keys(connected).length > 0;
      // With the credential broker on, the gateway's key becomes a token minted for this spawn (harness/broker-route.mjs);
      // Claude Code's adapter mints its own (engines/claude.mjs runViaBroker).
      if (gateway && brokerEnabled()) ({ connected, done } = await brokeredConnection(request, connection, connected));
      // A local spawn on its own tag is metered at the gateway: the run books worca's count (gatewayMetered).
      if (gateway && connection.tag && !execEnv?.remote) {
        const revoke = done;
        const meter = await gatewayMetered(meterKey, request.observe?.onEvent ?? noop);
        step = withRequest(request, { observe: { onEvent: meter.onEvent } });
        done = () => { meter.close(); revoke(); };
      }
    }
  }
  // The adapter's own input, from the request (its registry entry's `input`); `hooks` carries what is no request field:
  // the endpoint it connected, the settings its preparation left.
  const opts = engine.input(step, { ...(connected !== undefined ? { connected } : {}), extraSettings });
  if (_spawnTap.fn) _spawnTap.fn('adapter', engine.name, opts);
  try { return await engine.run(opts, turn); } finally { done(); }
}

const noop = () => {};

/**
 * Meter a spawn's model calls at the gateway (bridge/telemetry.mjs setBridgeMeter), as the sandbox relay meters a
 * remote one (exec-env/relay-usage.mjs): each `result` event carries what the gateway counted since the last as `relay`,
 * which the run books in place of the CLI's own figure (run-harness.mjs _relayedCost), so a cost limit counts a harness
 * that reports no cost. What no result covered goes out as `relayCost` when the spawn ends. `onEvent` is the step's
 * listener; the spawn listens through the returned one.
 * @returns {Promise<{onEvent:(e:object)=>void, close:()=>void}>}
 */
async function gatewayMetered(tag, onEvent) {
  const [{ createRouteMeter }, { setBridgeMeter }] = await Promise.all([import('../exec-env/relay-usage.mjs'), import('../bridge/telemetry.mjs')]);
  const meter = createRouteMeter();
  setBridgeMeter(tag, meter);
  let closed = false;
  return {
    onEvent(e) {
      if (e?.type !== 'result') return onEvent(e);
      const taken = meter.take();
      return onEvent(taken.messages ? { ...e, relay: { ...taken, source: 'gateway' } } : e);
    },
    close() {
      if (closed) return;
      closed = true;
      setBridgeMeter(tag, null);
      const rest = meter.take();
      if (rest.messages) { try { onEvent({ type: 'relayCost', messages: rest.messages, byModel: rest.byModel, source: 'gateway' }); } catch { /* listener */ } }
    },
  };
}
