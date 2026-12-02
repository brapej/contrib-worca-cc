// src/core/harness/broker-route.mjs — a spawn's token from the credential broker, for any harness (the harness contract
// C4, step 9f). With the broker on, worca holds no model key: a spawn spends from a broker slot with a short-lived token
// minted for it and revoked when it ends. Claude Code's adapter (engines/claude.mjs runViaBroker) mints one for its model
// env; a harness on a model reached through worca's gateway presents one to the gateway in place of the gateway's own
// key (the gateway forwards it to the model's slot, bridge/upstream.mjs).
import { brokerInfo, mintSpawnToken, revokeSpawnToken } from '../broker-client.mjs';
import { resolveBillTo, normalizeBillTo, currentOwner } from '../billing.mjs';
import { agentIdentity } from '../agent-user.mjs';
import { agentIdentityFor } from '../agent-pool.mjs';
import { modelSlot } from '../broker-routing.mjs';

/** How long a token lives, by the spawn's kind. */
export const SPAWN_TTL_SEC = Object.freeze({ aux: 600, test: 600, ask: 7200, phase: 86400 });
const KINDS = Object.keys(SPAWN_TTL_SEC);

/** Error in the recovery classes the orchestrator already knows (auth pauses, never retries blindly). */
export function brokerSpawnError(message, errorClass = 'auth') {
  const err = new Error(`worca-broker: ${message}`);
  err.errorClass = errorClass;
  return err;
}

/**
 * Mint the token one spawn spends from `slot` with. `spawn`: who pays (`billTo`), the spawn's `kind` (aux, test, ask,
 * phase), its run and chat, whether it runs as the paying person's agent user (`asAgent`) or in a sandbox (`execEnv`),
 * and its own cost cap (`maxBudgetUsd`). `info`: brokerInfo(). Throws brokerSpawnError.
 * @returns {Promise<{token:string, spawnId:string}>}
 */
export async function mintSpawnFor(spawn, slot, info) {
  let billTo = resolveBillTo(spawn.billTo);
  if (info.mode === 'multi' && (!billTo || billTo === 'local')) {
    billTo = normalizeBillTo(process.env.WORCA_BROKER_SYSTEM_BILL_TO);
    if (!billTo) throw brokerSpawnError('this action has no signed-in person to bill it to. Start it from the web UI, or set WORCA_BROKER_SYSTEM_BILL_TO for work nobody in particular starts');
  }
  const kind = KINDS.includes(spawn.kind) ? spawn.kind : 'phase';
  // Whether this spawn runs where no other person's agent can read it: an agent spawn under the paying person's own
  // pool user (not a resumed run's starter's), or a server-side spawn when agents run under their own users (they
  // can't read the server's processes). The broker uses a personal Claude subscription only for such spawns.
  const owner = normalizeBillTo(currentOwner()) || billTo;
  // A remote spawn runs in its run's own sandbox, which holds no token (the relay keeps it in worca): isolated when the
  // paying person owns the run, not when a teammate resumes or answers it (model-relay-design §7).
  const isolated = spawn.execEnv?.remote ? owner === billTo
    : spawn.asAgent
      ? owner === billTo && !!agentIdentityFor(owner)?.dedicated
      : !!agentIdentity();
  // A spawn with its own cost cap (an Ask turn's) gets the same cap as its token's budget.
  const budgetUsd = typeof spawn.maxBudgetUsd === 'number' && Number.isFinite(spawn.maxBudgetUsd) && spawn.maxBudgetUsd > 0 ? spawn.maxBudgetUsd : undefined;
  try {
    return await mintSpawnToken({
      billTo: billTo || 'local', slots: [slot], kind, ttlSec: SPAWN_TTL_SEC[kind],
      runId: spawn.runId || null, threadId: spawn.threadId || null, isolated, budgetUsd,
    });
  } catch (err) {
    throw brokerSpawnError(`cannot get a token for this spawn: ${err.message}`, err.status === 401 ? 'auth' : 'network');
  }
}

/** A step request's spawn, as mintSpawnFor reads it: an Ask chat (a locked-down access) spends as `ask`. */
export function spawnOfRequest(request) {
  const b = request.billing || {}; const i = request.isolation || {};
  return { billTo: b.payer, kind: b.kind || (request.access?.level === 'locked' ? 'ask' : 'phase'), runId: b.runId, threadId: b.threadId,
    asAgent: i.runAs === 'agent', execEnv: i.where, maxBudgetUsd: request.limits?.spendUsd };
}

const swapDeep = (v, from, to) => (typeof v === 'string' ? v.split(from).join(to)
  : Array.isArray(v) ? v.map((x) => swapDeep(x, from, to))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapDeep(x, from, to)])) : v);

/**
 * A gateway connection's spawn with the broker on (engines/gateway-connect.mjs `connected`): the gateway's own key,
 * wherever connect() put it, becomes a token minted for this spawn on the model's slot. A keyless local endpoint needs
 * none. Returns the connection to spawn with and `done()`, which revokes the token (call it when the spawn ends).
 * @returns {Promise<{connected:object, done:()=>void}>}
 */
export async function brokeredConnection(request, connection, connected) {
  const none = { connected, done: () => {} };
  const secret = (connected?.secrets || [])[0];
  if (!secret) return none;
  const ms = modelSlot(connection.model);
  if (ms && ms.error) throw brokerSpawnError(ms.error);
  if (!ms || ms.keyless) return none;
  let info;
  try { info = await brokerInfo(); } catch (err) { throw brokerSpawnError(err.message, 'network'); }
  const minted = await mintSpawnFor(spawnOfRequest(request), ms.slot, info);
  let revoked = false;
  return {
    connected: { ...swapDeep(connected, secret, minted.token), secrets: [minted.token] },
    done: () => { if (!revoked) { revoked = true; revokeSpawnToken(minted.spawnId); } },
  };
}
