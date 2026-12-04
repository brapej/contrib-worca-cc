// test/helpers/legacy-runner.mjs — tests that still speak the runner's old options (the 63 keys runClaude took) while
// production builds step requests (src/core/harness/request.mjs). Two tools, so a test keeps its old option shape and
// is rewritten only where it tests changed behaviour:
//   runLegacy(o)         runs old options as a step request, as runClaude did
//   asLegacyRunner(fake) wraps a fake runner that reads old options into one that takes a step request (a test seam
//                        such as _testing.runStep hands its runner a request)
//   legacyOptionsOf(r)   a step request as old options, for a test that records what its runner was handed
//   legacyRequest(o)     old options as a step request, for a test that hands a caller a request it wrote in the old shape
import { runStep, _spawnTap } from '../../src/core/harness/run-step.mjs';
import { requestFromLegacy, legacyFromRequest } from '../../src/core/harness/legacy.mjs';

/**
 * Run the runner's old options: they become one step request and run on its harness (or the offline mock).
 * @param {object} [o]
 * @returns {Promise<{text:string, exitCode:number}>}
 */
export async function runLegacy(o = {}) {
  if (_spawnTap.fn) _spawnTap.fn('caller', o);
  return runStep(requestFromLegacy(withoutTurn(o)), turnOf(o));
}

/** `rawEvents` and `agentsViaFile` are no request fields: how a session host's turn runs (runStep's `turn`). */
const TURN_KEYS = ['rawEvents', 'agentsViaFile'];
const turnOf = (o) => Object.fromEntries(TURN_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const withoutTurn = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !TURN_KEYS.includes(k)));

/**
 * A step request as the runner's old options (keys whose value is undefined are left out): what a test that records the
 * calls it sees reads.
 * @param {object} request
 * @returns {object}
 */
export function legacyOptionsOf(request) {
  return legacyFromRequest(request);
}

/**
 * A fake runner that reads old options, as one that takes a step request: it gets the options the request came from
 * (legacyFromRequest; keys whose value is undefined are left out), and a session host's turn switches (`rawEvents`,
 * `agentsViaFile`, `shared`: runStep's or a host transport's second argument) as the old options carried them.
 * @template T
 * @param {(o: object) => T} fake
 * @returns {(request: object, turn?: object) => T}
 */
export function asLegacyRunner(fake) {
  return (request, turn) => fake({ ...legacyFromRequest(request), ...hostTurnKeys(turn) });
}

const hostTurnKeys = (turn) => (turn && typeof turn === 'object'
  ? Object.fromEntries(['rawEvents', 'agentsViaFile', 'shared'].filter((k) => turn[k] !== undefined).map((k) => [k, turn[k]])) : {});

/**
 * The runner's old options as a step request (the MCP config's servers read onto it, as runClaude did).
 * @param {object} [o]
 * @returns {Readonly<object>}
 */
export function legacyRequest(o = {}) {
  return requestFromLegacy(o);
}
