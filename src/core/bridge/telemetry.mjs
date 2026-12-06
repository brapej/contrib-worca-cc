// src/core/bridge/telemetry.mjs
// What the bridge did, for the run surfaces (model-bridge-design.md §7.2,
// §8.6): a per-tag counter of premium-request-INITIATING calls (a user turn,
// as opposed to a tool-result continuation the upstream bills as part of the
// same request) and an event stream the harness can subscribe to. The tag is
// the run's execution id, threaded through resolveModelEnv → the bridge URL.

import { EventEmitter } from 'node:events';

/** Emits 'call' {tag, catalogId, provider, api, initiator} and 'failure'
 *  {tag, catalogId, status, message}. (Not 'error': an EventEmitter throws on
 *  an unlistened 'error' event, and telemetry must never fail a request.) */
export const bridgeEvents = new EventEmitter();
bridgeEvents.setMaxListeners(50);

const calls = new Map();   // tag -> { initiated, continued, errors, free }
const MAX_TAGS = 5000;

function slot(tag) {
  const k = tag || '';
  let s = calls.get(k);
  if (!s) {
    if (calls.size >= MAX_TAGS) calls.delete(calls.keys().next().value);
    s = { initiated: 0, continued: 0, errors: 0, free: 0 };
    calls.set(k, s);
  }
  return s;
}

/**
 * Book one upstream call. `initiator` is 'user' | 'agent' (§7.1). `free`: an OpenRouter
 * `:free` model, where EVERY call (continuations too) spends one of the day's free requests
 * (openrouter-free.mjs); `account` names the key it spent from, when the bridge knows it.
 */
export function recordBridgeCall({ tag, catalogId, provider, api, initiator, free = false, account = null }) {
  const s = slot(tag);
  if (initiator === 'agent') s.continued += 1; else s.initiated += 1;
  if (free) s.free += 1;
  bridgeEvents.emit('call', { tag: tag || '', catalogId, provider, api, initiator, free, account });
}

/** Book one failed upstream call. */
export function recordBridgeError({ tag, catalogId, provider, status, message, account = null }) {
  slot(tag).errors += 1;
  bridgeEvents.emit('failure', { tag: tag || '', catalogId, provider, status, message, account });
}

// A tag's usage meter (exec-env/relay-usage.mjs createRouteMeter): worca's own count of what a spawn on a gateway model
// used, fed every answer the gateway's core writes for that tag (bridge/server.mjs metered). A harness that reports no
// cost of its own is booked by it (harness/run-step.mjs). Set while the spawn runs.
const meters = new Map();   // meter key -> route meter
/** Marks the part of a URL tag that names one spawn's own meter: `<execution id>#<spawn>`. */
export const METER_SEP = '#';
/** A URL tag as the tag its calls are counted under and the key of the meter that counts them (a spawn's own, or the tag). */
export function splitBridgeTag(raw) {
  const s = String(raw || '');
  const at = s.indexOf(METER_SEP);
  return at < 0 ? { tag: s, meterKey: s } : { tag: s.slice(0, at), meterKey: s };
}
/** Open (`meter`) or close (null) the usage meter of `tag` (a spawn's meter key). */
export function setBridgeMeter(tag, meter) { if (!tag) return; if (meter) meters.set(tag, meter); else meters.delete(tag); }
/** The open usage meter of `tag`, or null. */
export function bridgeMeterFor(tag) { return (tag && meters.get(tag)) || null; }

/** Counters for a tag: {initiated, continued, errors, free}; zeros when unseen. */
export function bridgeCallsFor(tag) {
  const s = calls.get(tag || '');
  return s ? { ...s } : { initiated: 0, continued: 0, errors: 0, free: 0 };
}

// The USD an upstream itself reported for a tag's calls (OpenRouter's
// usage.cost). Kept apart from the call counters: a priced call is the
// exception, and the run harness prefers this figure over the CLI's $0.
const costs = new Map();   // tag -> { costUsd, calls }

/** Book the cost one upstream call reported. Ignores anything but a finite, non-negative number. */
export function recordBridgeCost({ tag, costUsd }) {
  const n = Number(costUsd);
  if (costUsd == null || !Number.isFinite(n) || n < 0) return;
  const k = tag || '';
  let c = costs.get(k);
  if (!c) {
    if (costs.size >= MAX_TAGS) costs.delete(costs.keys().next().value);
    c = { costUsd: 0, calls: 0 };
    costs.set(k, c);
  }
  // Rounded to 1e-9 USD: summing float fractions of a cent would otherwise drift.
  c.costUsd = Math.round((c.costUsd + n) * 1e9) / 1e9;
  c.calls += 1;
}

/** The upstream-reported cost for a tag: {costUsd, calls}, or null when no call reported one. */
export function bridgeCostFor(tag) {
  const c = costs.get(tag || '');
  return c ? { ...c } : null;
}

/** Forget a tag's counters and cost (a finished run). */
export function forgetBridgeTag(tag) { calls.delete(tag || ''); costs.delete(tag || ''); }

/** Test hook. */
export function _resetBridgeTelemetry() { calls.clear(); costs.clear(); meters.clear(); }
