// src/core/harness/connection.mjs — how a model reaches a harness (the harness contract C4,
// plans/harness-contract-design.md): over the harness's own sign-in, or over an endpoint.
//   { kind: 'signin', harness, model }
//   { kind: 'endpoint', via: 'gateway'|'direct'|'routing', model, provider?, api? }
//     gateway: worca's gateway (the model bridge) serves an API the harness speaks and forwards to the provider;
//     direct:  the harness's CLI reaches the provider's API itself (Codex on an OpenAI Responses endpoint);
//     routing: the catalog entry's own endpoint env (an Anthropic-style ANTHROPIC_BASE_URL).
// Each adapter's `connect(connection, o)` returns what points its CLI at the connection: `{ env?, args?, secrets?,
// refusal? }`. A step request carries the connection as `model.connection` (the run's model routing env, `model.env`,
// stays until every caller sets the connection instead).
import { findBridgedEntry } from '../bridge/registry.mjs';
import { modelHasBaseUrlRouting } from '../config.mjs';
import { findCodexEndpointEntry } from '../engines/codex-endpoint.mjs';
import { factsOf, defaultHarness } from '../../shared/harness/index.mjs';
import { GATEWAY_FRONTS } from '../../shared/connections.mjs';

/**
 * The connection of `modelId` on `harness`: an endpoint when the catalog routes it (bridged through the gateway,
 * a harness's own direct endpoint, or a routing env), else the harness's own sign-in. Never throws.
 * @param {string|null|undefined} modelId
 * @param {string} [harness]
 */
export function connectionFor(modelId, harness = defaultHarness()) {
  const id = typeof modelId === 'string' ? modelId.trim() : '';
  const h = harness || defaultHarness();
  if (!id) return { kind: 'signin', harness: h, model: null };
  const facts = factsOf(h);
  try {
    const direct = findCodexEndpointEntry(id);
    if (direct && (facts?.endpoint?.direct || []).includes(direct.upstream.api)) {
      return { kind: 'endpoint', via: 'direct', model: direct.id, provider: direct.upstream.provider, api: direct.upstream.api };
    }
  } catch { /* an unreadable catalog leaves the sign-in */ }
  try {
    const bridged = findBridgedEntry(id);
    if (bridged) return { kind: 'endpoint', via: 'gateway', model: bridged.id, provider: bridged.upstream.provider, api: bridged.upstream.api || null };
  } catch { /* as above */ }
  try {
    if (modelHasBaseUrlRouting(id)) return { kind: 'endpoint', via: 'routing', model: id };
  } catch { /* as above */ }
  return { kind: 'signin', harness: h, model: id };
}

/**
 * The gateway connection a caller puts on a step request (`model.connection`) for `modelId` on `harness`, or undefined:
 * a catalog model worca's gateway serves, on a harness other than Claude Code whose facts switch its front on
 * (connectionRefusal). runStep then connects the adapter to it (harness/run-step.mjs). Claude Code keeps its routing env
 * (`model.env`), and so does a harness whose front is off. `tag`: the spawn's own gateway tag, when it has one.
 * @returns {{kind:'endpoint', via:'gateway', model:string, provider?:string, api?:string|null, tag?:string}|undefined}
 */
export function gatewayConnectionFor(modelId, harness, { tag } = {}) {
  const h = harness || defaultHarness();
  if (h === defaultHarness()) return undefined;
  const connection = connectionFor(modelId, h);
  if (connection.kind !== 'endpoint' || connection.via !== 'gateway' || connectionRefusal(connection, h)) return undefined;
  return tag ? { ...connection, tag } : connection;
}

// Tests only: the gateway fronts to treat as switched on per harness, in place of the facts' (null: the facts).
let testFronts = null;
/** Tests only: simulate switched-on gateway fronts (`{ qwen: ['openai-chat'] }`), or null to read the facts again. */
export function _setGatewayFrontsForTests(fronts) { testFronts = fronts || null; }

/**
 * Whether `harness` can take `connection`, or why not: a sign-in belongs to its own harness; an endpoint needs an API
 * the harness was checked on: through the gateway, a front its facts' `endpoint.gateway` lists (a live run passed);
 * directly, the provider's own API in `endpoint.verified`; by routing, Anthropic Messages. runStep and the routed-model
 * refusal of the run-start gate read this.
 * @returns {string|null}
 */
export function connectionRefusal(connection, harness) {
  const h = harness || defaultHarness();
  const verified = factsOf(h)?.endpoint?.verified || [];
  if (!connection || connection.kind === 'signin') return null;
  const m = connection.model ? `model "${connection.model}"` : 'the model';
  if (connection.via === 'routing') return verified.includes('anthropic-messages') ? null : `${m} is routed to a custom endpoint for Claude Code and cannot run on ${h}`;
  if (connection.via === 'direct') return verified.includes(connection.api) ? null : `${m} is on its own ${connection.api} endpoint, which ${h} does not reach`;
  // `unchecked`: the endpoint probe's own run (tools/harness-endpoint-probe.mjs), the live check a front needs first.
  if (connection.unchecked === true) return null;
  const fronts = (testFronts ? testFronts[h] : factsOf(h)?.endpoint?.gateway) || [];
  return GATEWAY_FRONTS.some((api) => fronts.includes(api)) ? null : `${m} runs through worca's model bridge, which ${h} cannot use yet`;
}

/**
 * What points `harness`'s CLI at `connection` (its adapter's `connect`), or `{}` when it has none. Resolves.
 * @param {(name:string)=>object} adapterOf  engines/index.mjs getEngine
 */
export async function connect(connection, harness, { adapterOf, tag } = {}) {
  const adapter = adapterOf(harness || defaultHarness());
  return typeof adapter?.connect === 'function' ? ((await adapter.connect(connection, { tag })) || {}) : {};
}
