// src/core/harness/request.mjs — one step request, the same for every harness (the harness contract, C1 in
// plans/harness-contract-design.md). A caller says what the step needs; each harness's adapter (and its plan, C3)
// says how far it can hold it. Every field is listed in REQUEST_FIELDS with its type and what happens when a harness
// cannot hold it: `refuse` (the step never runs), `needsConsent` (it runs once a person allows it unguarded) or `drop`
// (it runs without, and the run log says so). An unknown key throws; `extras.<harness>` belongs to that harness alone
// and every other harness ignores it.
//
// Requests are frozen shallowly: the request and each section. `control.signal`, `observe.onEvent` and
// `isolation.where` (a remote execution environment) are live objects and stay as given. `withRequest(request, patch)`
// makes a changed copy.

const F = (type, cannotHold, doc) => Object.freeze({ type, cannotHold, doc });

/** Every field of a request, by section. `harness` and `bin` sit at the top. */
export const REQUEST_FIELDS = Object.freeze({
  harness: F('string', 'refuse', 'which harness runs the step (claude, codex, copilot, cursor, gemini, goose, opencode, qwen)'),
  bin: F('string', 'drop', "the harness CLI to run, only when the caller named one; else the harness's own default"),
  task: Object.freeze({
    instructions: F('string', 'refuse', 'the system prompt worca writes for the agent'),
    instructionsMode: F("'append'|'replace'", 'drop', "append to the harness's own system prompt, or replace it"),
    prompt: F('string', 'refuse', 'the task'),
    attachments: F("[{kind:'image', path}]", 'drop', "this turn's images"),
  }),
  workspace: Object.freeze({
    cwd: F('string', 'refuse', 'the folder the agent works in'),
    git: F('boolean', 'drop', 'false: a folder without git (nothing asks git)'),
    dirs: F('[string]', 'drop', 'folders beside the cwd the agent reads and writes (memory, the run scratch)'),
    writeDirs: F('[string]', 'drop', 'folders outside the cwd the step writes its outputs to'),
    fileLimits: F('{readOnly?:string[], writeOnly?:string[]}', 'refuse', 'readOnly: the only files a call may read; writeOnly: the only folders it may write'),
  }),
  access: Object.freeze({
    level: F("'locked'|'read'|'write'", 'refuse', "locked: worca's own tools only; read: no writes; write: the step's folders"),
    shell: F('boolean', 'drop', 'a shell is offered'),
    search: F('boolean', 'drop', 'file read and search tools are offered'),
    web: F('boolean', 'drop', 'web fetch and search are offered'),
    subagents: F('boolean', 'drop', 'the agent may start sub-agents'),
    skills: F('boolean', 'drop', 'skills are offered'),
    mcp: F('{servers?, grants?, only?, configPath?}', 'refuse', 'the MCP servers attached, the single tools granted, and whether only these load'),
    sandbox: F('string|null', 'drop', 'the older form, when the level does not say it (scaffolding)'),
    lockdownValue: F('unknown', 'drop', 'the older form, when not true (scaffolding)'),
  }),
  rules: F('[rule]', 'needsConsent', 'guardrail deny rules (harness/rules.mjs), each with its origin and original text'),
  model: Object.freeze({
    id: F('string|null', 'refuse', 'the catalog model id; null or absent: the harness decides'),
    harnessDefault: F('boolean', 'drop', "true: the harness's own default model, named by none (\"Let Codex decide\")"),
    effort: F('string', 'drop', 'reasoning effort'),
    env: F('object', 'refuse', "the model's routing env, as a caller resolved it (until every caller sets the connection)"),
    connection: F('{kind, via?, model?, provider?, api?}', 'refuse', 'how the model reaches the harness (harness/connection.mjs); the adapter connects it'),
  }),
  session: Object.freeze({
    resume: F('string', 'drop', 'a stored session id to continue'),
    persist: F('boolean', 'drop', 'false: the harness keeps no transcript of the call'),
    cold: F('boolean', 'drop', 'a cold re-dispatch: the step starts over after its conversation was lost (the session host reads it)'),
  }),
  limits: Object.freeze({
    turns: F('number', 'drop', 'the most agent turns'),
    spendUsd: F('number|null', 'needsConsent', 'the most a call may spend'),
  }),
  delegation: Object.freeze({
    agents: F('object', 'drop', 'sub-agent definitions by name'),
    sharedInstructions: F('string', 'drop', 'instructions every sub-agent gets'),
  }),
  context: Object.freeze({
    skills: F('[string]', 'drop', 'skill plugin folders'),
    memoryLoads: F('string', 'drop', 'the file that logs which memory notes loaded'),
  }),
  isolation: Object.freeze({
    cleanEnv: F('boolean', 'refuse', "a minimal env instead of worca's own"),
    envAllow: F('[string]', 'refuse', 'env names a clean env keeps'),
    env: F('object', 'refuse', 'env the step adds'),
    runAs: F("'agent'|unknown", 'refuse', "'agent': run as the agent user when the container has one"),
    where: F('object', 'refuse', 'a remote execution environment (live object)'),
    outwardGuard: F('object', 'refuse', "a workflow test try's outward guard"),
    userConfig: F("'signInOnly'", 'refuse', "signInOnly: none of the person's own settings but the sign-in"),
    runLoadsUserSettings: F('boolean', 'drop', "a try's normal run loads the person's settings"),
  }),
  observe: Object.freeze({
    onEvent: F('function', 'refuse', 'receives the normalized events (engines/events.mjs)'),
    redact: F('[string]', 'refuse', 'secret values to redact from events, text and errors'),
    partialText: F('boolean', 'drop', 'stream text as it is written'),
    subagentText: F('boolean', 'drop', "forward sub-agents' text"),
  }),
  control: Object.freeze({ signal: F('AbortSignal', 'refuse', 'stops the step') }),
  billing: Object.freeze({
    payer: F('string', 'drop', 'who pays (credential broker)'),
    kind: F('string', 'drop', "the spawn's kind (its token's lifetime)"),
    runId: F('string', 'drop', 'the run it belongs to'),
    threadId: F('string', 'drop', 'the chat it belongs to'),
  }),
  extras: F('{[harness]: object}', 'drop', 'what only one harness reads; every other harness ignores it'),
  test: Object.freeze({
    mock: F('boolean', 'drop', 'force the offline mock'),
    mockWriteTargets: F('[string]', 'drop', 'the folders the mock implementer writes'),
    argvInlineLimit: F('number', 'drop', 'tests: force the staged command line'),
  }),
});

const SECTIONS = Object.freeze(Object.keys(REQUEST_FIELDS).filter((k) => !(REQUEST_FIELDS[k] && typeof REQUEST_FIELDS[k].type === 'string')));
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** The names of every field a request may carry, `section.field` (top-level ones bare). */
export function requestFieldNames() {
  const out = [];
  for (const [k, v] of Object.entries(REQUEST_FIELDS)) {
    if (typeof v.type === 'string') out.push(k);
    else for (const f of Object.keys(v)) out.push(`${k}.${f}`);
  }
  return out;
}

/**
 * A request from its parts: unknown sections or fields throw, `undefined` fields are left out, the request and each
 * section frozen.
 * @param {object} input
 * @returns {Readonly<object>}
 */
export function makeRequest(input = {}) {
  if (!isPlain(input)) throw new TypeError('makeRequest: a request is a plain object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (!Object.hasOwn(REQUEST_FIELDS, k)) throw new TypeError(`makeRequest: unknown request field "${k}"`);
    if (!SECTIONS.includes(k)) { out[k] = v; continue; }
    if (!isPlain(v)) throw new TypeError(`makeRequest: "${k}" is a section (an object)`);
    const section = {};
    for (const [f, fv] of Object.entries(v)) {
      if (fv === undefined) continue;
      if (!Object.hasOwn(REQUEST_FIELDS[k], f)) throw new TypeError(`makeRequest: unknown request field "${k}.${f}"`);
      section[f] = fv;
    }
    if (Object.keys(section).length) out[k] = Object.freeze(section);
  }
  if (out.extras !== undefined) {
    if (!isPlain(out.extras)) throw new TypeError('makeRequest: "extras" maps a harness to its own options');
    out.extras = Object.freeze(Object.fromEntries(Object.entries(out.extras).filter(([, x]) => x !== undefined).map(([h, x]) => [h, Object.freeze({ ...x })])));
  }
  return Object.freeze(out);
}

/**
 * A changed copy: each section of `patch` merged over the request's (a field set to `undefined` is removed); a
 * top-level field replaced. `extras` merges per harness.
 */
export function withRequest(request, patch = {}) {
  const next = { ...request };
  for (const [k, v] of Object.entries(patch)) {
    if (SECTIONS.includes(k) && isPlain(v)) {
      const merged = { ...(request[k] || {}), ...v };
      next[k] = merged;
    } else if (k === 'extras' && isPlain(v)) {
      const merged = { ...(request.extras || {}) };
      for (const [h, x] of Object.entries(v)) merged[h] = x === undefined ? undefined : { ...(merged[h] || {}), ...x };
      next.extras = merged;
    } else next[k] = v;
  }
  return makeRequest(next);
}

/** Whether `x` is a step request (frozen, every key a request field) rather than the runner's older options. */
export function isStepRequest(x) {
  return !!x && typeof x === 'object' && Object.isFrozen(x) && Object.keys(x).every((k) => Object.hasOwn(REQUEST_FIELDS, k));
}

/** The harness a request runs on (`claude` when it names none). */
export const harnessOf = (request) => request?.harness || 'claude';
