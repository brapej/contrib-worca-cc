// src/shared/connections.mjs
// Harness ⟂ provider ⟂ model. A catalog model reaches its endpoint over a CONNECTION, and the harnesses that can
// run it follow from that connection — they are derived here, never declared:
//   signin    the harness's own sign-in (Claude Code login, ChatGPT for Codex, Cursor, Gemini CLI, Qwen Code, Goose's and OpenCode's providers). A subscription belongs to
//             its harness, so the model runs there and nowhere else. The entry's `engine` names that harness.
//   env       routing env for Claude Code (ANTHROPIC_BASE_URL …): an Anthropic-format endpoint. Claude Code only.
//   provider  a provider worca knows (`upstream`: copilot / openai / anthropic over a wire protocol). Claude Code
//             reaches every one through worca's bridge; Codex reaches an OpenAI-compatible Responses endpoint
//             itself (engines/codex-endpoint.mjs). Copilot and the sign-in engines (Cursor, Gemini CLI, Goose, OpenCode, Qwen Code)
//             take one through the gateway once a live run checked their front (facts endpoint.gateway); today OpenCode.
// The `copilot` PROVIDER (GitHub Copilot's API, reached through the bridge) is not the Copilot harness: a Copilot
// sign-in row (`engine:'copilot'`) runs on the Copilot CLI only.
// ONE source for the server and the browser (served as-is under /src/shared). Import-free but for engine-switch.
import { ENGINES, MODEL_ENGINE_NAMES, ENGINE_NAMES, engineLabel, HARNESS_FACTS } from './engine-switch.mjs';
import { takesRoutingEnv } from './harness/index.mjs';
import { COPILOT_PROVIDER } from './providers.mjs';

export const PROVIDER_LABELS = Object.freeze({ copilot: 'GitHub Copilot', openai: 'OpenAI-compatible', anthropic: 'Anthropic-compatible' });
/** The name of each harness's own sign-in, as a provider. */
export const SIGNIN_LABELS = Object.freeze(Object.fromEntries(Object.entries(HARNESS_FACTS).map(([n, f]) => [n, f.signIn.label])));

const signinEngine = (m) => (m && MODEL_ENGINE_NAMES.includes(m.engine) ? m.engine : 'claude');

/** The model APIs worca's gateway (the model bridge, src/core/bridge) serves a harness (the harness contract C4, step 9).
 *  A harness reaches a key or endpoint provider through the gateway on a front its facts' `endpoint.gateway` lists:
 *  one checked by a live run with its CLI. */
export const GATEWAY_FRONTS = Object.freeze(['anthropic-messages', 'openai-chat', 'openai-responses', 'gemini']);

/** The harnesses that reach `upstream` themselves, without the gateway (their facts' `endpoint.direct`): an
 *  OpenAI-compatible endpoint of that API, no OpenRouter routing. */
export function directReach(upstream) {
  if (!upstream || upstream.provider !== 'openai' || upstream.openrouter) return [];
  return ENGINE_NAMES.filter((h) => (HARNESS_FACTS[h].endpoint.direct || []).includes(upstream.api));
}

/** Whether Codex can connect to `upstream` itself: an OpenAI-compatible Responses endpoint, no OpenRouter routing
 *  (model-env.mjs codexUpstreamProblem holds the same rule for writes). */
export function codexReaches(upstream) {
  return directReach(upstream).includes('codex');
}

/**
 * The connection of a catalog entry (settings / plugin / policy shape: `upstream`, `env`) or of a composed catalog
 * row (`connection`, or `bridged` + `upstreamApi`, `routed`). Never throws.
 * @returns {{kind:'signin', engine:string} | {kind:'env'} | {kind:'provider', provider:string, api:string|null, codex:boolean, prefer:string}}
 */
export function connectionOf(m) {
  if (m && m.connection && typeof m.connection === 'object' && m.connection.kind) return m.connection;
  const up = m?.upstream && typeof m.upstream === 'object' ? m.upstream
    : (m?.bridged ? { provider: m.bridged, api: m.upstreamApi || null, openrouter: !!m.openrouter } : null);
  if (up && up.provider) {
    // `bridgedHost`: a composed row's GitHub host when its Copilot sign-in is a GHE.com tenant (config.mjs bridgeShape).
    const host = up.provider === COPILOT_PROVIDER && typeof m.bridgedHost === 'string' && m.bridgedHost ? { host: m.bridgedHost } : {};
    return { kind: 'provider', provider: up.provider, api: up.api || null, codex: codexReaches(up), direct: directReach(up), prefer: signinEngine(m), ...host };
  }
  if (m?.env && typeof m.env === 'object' && 'ANTHROPIC_BASE_URL' in m.env) return { kind: 'env' };
  if (m?.routed && !m?.bridged && takesRoutingEnv(signinEngine(m))) return { kind: 'env' };
  return { kind: 'signin', engine: signinEngine(m) };
}

/** Every harness that can run the entry, in list order. A row the server composed carries them (`harnesses`). */
export function harnessesOf(m) {
  if (Array.isArray(m?.harnesses)) return m.harnesses;
  const c = connectionOf(m);
  if (c.kind === 'signin') return [c.engine];
  const verified = (h, api) => HARNESS_FACTS[h].endpoint.verified.includes(api);
  // An Anthropic-style endpoint the entry routes to (its routing env): every harness verified on Anthropic Messages.
  if (c.kind === 'env') return ENGINE_NAMES.filter((h) => verified(h, 'anthropic-messages'));
  // A key or endpoint provider: through the gateway, every harness checked live on a front it serves; directly, every harness
  // that reaches the provider's own API itself. The entry's own engine first: its preferred harness.
  const { via, direct } = endpointReach(c);
  const all = [...via, ...direct];
  return all.includes(c.prefer) ? [c.prefer, ...all.filter((h) => h !== c.prefer)] : all;
}

/** The harnesses that reach a key or endpoint provider's entry through worca's gateway, and those that reach it directly. */
function endpointReach(c) {
  const verified = (h, api) => HARNESS_FACTS[h].endpoint.verified.includes(api);
  const via = ENGINE_NAMES.filter((h) => GATEWAY_FRONTS.some((api) => (HARNESS_FACTS[h].endpoint.gateway || []).includes(api)));
  // A connection built before `direct` (a row's, a test's) says only whether Codex reaches it.
  const reach = c.direct ?? (c.codex ? directReach({ provider: c.provider, api: c.api }) : []);
  return { via, direct: reach.filter((h) => !via.includes(h) && verified(h, c.api)) };
}

/** Whether `engine` (other than Claude Code) reaches the entry only through worca's gateway: a provider model added to
 *  the catalog, not one the harness signs in to or reaches itself. A starting pick prefers the harness's own models. */
export function onlyThroughGateway(m, engine) {
  if (!engine || engine === 'claude') return false;
  const c = connectionOf(m);
  if (c.kind !== 'provider' || c.prefer === engine) return false;
  const { via, direct } = endpointReach(c);
  return via.includes(engine) && !direct.includes(engine);
}

/** `models` with those `engine` reaches only through the gateway after the rest (order kept otherwise). */
export function preferOwnModels(models, engine) {
  const list = Array.isArray(models) ? models : [];
  return [...list.filter((m) => !onlyThroughGateway(m, engine)), ...list.filter((m) => onlyThroughGateway(m, engine))];
}

/** Can a run (or chat) on `engine` run the entry? A missing engine is Claude. */
export function runsOn(m, engine) {
  return harnessesOf(m).includes(engine || 'claude');
}

/** The provider an entry's tokens are billed to, for display: 'Claude sign-in', 'OpenAI-compatible', … */
export function connectionLabel(m) {
  const c = connectionOf(m);
  if (c.kind === 'signin') return SIGNIN_LABELS[c.engine] || `${engineLabel(c.engine)} sign-in`;
  if (c.kind === 'env') return 'Custom endpoint';
  const name = PROVIDER_LABELS[c.provider] || c.provider;
  return c.host ? `${name} · ${c.host}` : name;   // a GHE.com tenant says which one
}

/** A stable key for "the same connection" (a usage limit spent on one is spent for every model on it). */
export function connectionKey(m) {
  const c = connectionOf(m);
  if (c.kind === 'signin') return `signin:${c.engine}`;
  if (c.kind === 'env') return `env:${String(m?.id || '').toLowerCase()}`;
  return `provider:${c.provider}`;
}

/** "Claude Code and Codex" — the harnesses that run an entry, in words. */
export function harnessesLabel(m) {
  const l = harnessesOf(m).map(engineLabel);
  return l.length < 2 ? (l[0] || '') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`;
}

// Effort vocabularies per harness (model-env.mjs EFFORTS / CODEX_EFFORTS / CURSOR_EFFORTS / COPILOT_EFFORTS / GOOSE_EFFORTS / OPENCODE_EFFORTS / GEMINI_EFFORTS / QWEN_EFFORTS; kept equal by a test).
export const HARNESS_EFFORTS = Object.freeze(Object.fromEntries(Object.entries(HARNESS_FACTS).map(([n, f]) => [n, Object.freeze([...f.efforts])])));

/** An effort picked in one harness's vocabulary, as the closest one `engine` takes, or null when it takes none.
 *  A model that runs on two harnesses keeps one effort list (its own engine's); the other harness gets the nearest. */
export function effortOn(effort, engine) {
  const list = HARNESS_EFFORTS[engine || 'claude'];
  if (!effort || !list) return effort || null;
  if (!list.length) return null;
  if (list.includes(effort)) return effort;
  const rank = { none: -1, minimal: 0, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
  if (!(effort in rank)) return null;
  return list.reduce((best, e) => (Math.abs(rank[e] - rank[effort]) < Math.abs(rank[best] - rank[effort]) ? e : best), list[0]);
}

/** An entry's efforts as `engine` offers them (mapped, de-duplicated, in that harness's order). */
export function effortsOn(m, engine) {
  const list = HARNESS_EFFORTS[engine || 'claude'];
  if (!list) return Array.isArray(m?.efforts) ? [...m.efforts] : [];
  const own = Array.isArray(m?.efforts) ? m.efforts : [];
  const mapped = new Set(own.map((e) => effortOn(e, engine)).filter(Boolean));
  return list.filter((e) => mapped.has(e));
}

/** The efforts a pinned pick of `m` may send on `engine`: the model's own, in its order, then what effortsOn(m, engine)
 *  adds (the harness's mapped ones). */
export function pickEffortsOn(m, engine) {
  const own = Array.isArray(m?.efforts) ? m.efforts : [];
  return [...own, ...effortsOn(m, engine).filter((e) => !own.includes(e))];
}

/** A free catalog id for a model `upstreamId` reached through `provider` ('openai', 'copilot', 'anthropic', or 'gw' for a
 *  routing-env endpoint): the id is worca's handle, the upstream id is what the endpoint is sent. */
export function suggestModelHandle(upstreamId, provider = 'gw') {
  const base = String(upstreamId || '').trim().toLowerCase().replace(/[^a-z0-9._[\]-]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
  return `${provider || 'gw'}-${base}`;
}

/** "Runs on Claude Code and OpenAI Codex — …" for the model editor: what a connection reaches, in words. */
export function runsOnText(connection) {
  const hs = harnessesOf({ connection });
  if (connection.kind === 'signin') return `Runs on ${engineLabel(connection.engine)} only — a subscription works in its own harness.`;
  if (connection.kind === 'env') return 'Runs on Claude Code only — the routing env is Claude Code\'s.';
  // Through the bridge: Claude Code and every harness whose gateway front is switched on (its facts' endpoint.gateway).
  const bridged = hs.filter((h) => h !== 'codex').map(engineLabel);
  const via = bridged.length < 2 ? (bridged[0] || engineLabel('claude')) : `${bridged.slice(0, -1).join(', ')} and ${bridged.at(-1)}`;
  return hs.includes('codex')
    ? `Runs on ${via} (through worca's bridge) and ${engineLabel('codex')} (directly).`
    : `Runs on ${via}, through worca's bridge. ${engineLabel('codex')} reaches only an OpenAI-compatible Responses endpoint without OpenRouter routing.`;
}

/** Engines that own catalog models, for pickers that group by harness. */
export const CONNECTION_ENGINES = MODEL_ENGINE_NAMES;
export { ENGINES };

/** Every model dropdown groups its models by connection — what a model signs in or spends with, the one grouping all
 *  pickers share: the engine's own sign-in first, then the other sign-ins, custom endpoints, then each provider.
 *  Inside a group the catalog order holds (built-ins newest first, then the user's in the order added). */
export function modelGroups(models, { engine = 'claude' } = {}) {
  const rank = (m) => { const c = connectionOf(m); return c.kind === 'signin' ? (c.engine === engine ? 0 : 1) : c.kind === 'env' ? 2 : 3; };
  const groups = new Map();
  for (const m of Array.isArray(models) ? models : []) {
    if (!m || typeof m.id !== 'string') continue;
    const label = connectionLabel(m);
    if (!groups.has(label)) groups.set(label, { label, rank: rank(m), models: [] });
    groups.get(label).models.push(m);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).map(({ label, models: ms }) => ({ label, models: ms }));
}

/** Who added a model, as an option suffix (its group already says how it connects): "", " · team policy", " · <plugin>". */
export function modelSourceSuffix(m) {
  return m?.custom === 'policy' ? ' · team policy' : m?.custom === 'plugin' ? ` · ${m.plugin || 'plugin'}` : '';
}
