// src/core/harness/plan.mjs — how far a harness can hold a step request (the harness contract, C3 in
// plans/harness-contract-design.md). Each adapter's `plan(request, ctx)` answers every field the request sets:
//   { field: 'rules[0]', answer: 'partly', how: 'as a command rule; a redirect or variable slips past' }
//   { field: 'limits.spendUsd', answer: 'worca', how: "worca's own cost limits count it" }
//   { field: 'access.level', answer: 'refused', why: 'no read-only mode unless locked down' }
// Answers: `held` (the harness holds it), `partly` (in part, and says how far), `worca` (worca enforces or provides it),
// `dropped` (the step runs without it), `refused` (the step cannot run with it). A set field with no answer counts as
// refused. Whether a dropped field needs a person's consent is the field's own fact (REQUEST_FIELDS `cannotHold`).
// `ctx` carries what changes an answer: `remote` (a sandbox runs it), `driver`, `platform`, `projectDir`.
import { REQUEST_FIELDS, makeRequest } from './request.mjs';
import { ruleFromClaude } from './rules.mjs';
import { factsOf } from '../../shared/harness/index.mjs';

export const ANSWERS = Object.freeze(['held', 'partly', 'worca', 'dropped', 'refused']);

/** The field of a request field path: `rules[2]` -> `rules`, `access.mcp.servers[0]` -> `access.mcp`. */
const fieldDef = (path) => {
  const [section, sub] = String(path).replace(/\[\d+\]/g, '').split('.');
  const s = REQUEST_FIELDS[section];
  if (!s) return null;
  return typeof s.type === 'string' ? s : (sub && s[sub]) || null;
};

/**
 * The fields a request sets that need an answer, as paths: each section's set fields, each rule (`rules[i]`), each MCP
 * server (`access.mcp.servers[i]`). The harness's own extras need none (it reads them), another harness's are ignored.
 */
export function setFields(request, harness = request?.harness || 'claude') {
  const out = [];
  for (const [k, v] of Object.entries(request || {})) {
    if (k === 'harness' || k === 'extras' || v === undefined) continue;
    if (k === 'rules') { (Array.isArray(v) ? v : []).forEach((_, i) => out.push(`rules[${i}]`)); continue; }
    if (k === 'bin') { out.push('bin'); continue; }
    for (const [f, fv] of Object.entries(v)) {
      if (fv === undefined) continue;
      if (k === 'access' && f === 'mcp') {
        const servers = Array.isArray(fv.servers) ? fv.servers : [];
        servers.forEach((_, i) => out.push(`access.mcp.servers[${i}]`));
        if (fv.grants !== undefined || fv.only !== undefined || fv.configPath !== undefined) out.push('access.mcp');
        continue;
      }
      out.push(`${k}.${f}`);
    }
  }
  void harness;
  return out;
}

/**
 * Check a plan against its request: every answer is one of ANSWERS; every set field has one, else it is added as
 * `refused` ("no answer"). Returns the full list, in the request's field order, answers to fields the request does not
 * set left out.
 */
export function checkPlan(request, answers) {
  const by = new Map();
  for (const a of answers || []) {
    if (!ANSWERS.includes(a.answer)) throw new TypeError(`checkPlan: ${a.field}: unknown answer ${JSON.stringify(a.answer)}`);
    by.set(a.field, a);
  }
  return setFields(request).map((f) => by.get(f) || { field: f, answer: 'refused', why: 'the harness gives no answer for it' });
}

/** The answers that stop the step. */
export const refusals = (answers) => (answers || []).filter((a) => a.answer === 'refused');

/** The answers a person must allow (`Allow unguarded`): dropped or partly-held fields whose fact says so. */
export const consentNeeded = (answers) => (answers || []).filter((a) => (a.answer === 'dropped' || a.answer === 'partly')
  && fieldDef(a.field)?.cannotHold === 'needsConsent');

/** The run-log lines of the answers that change what the step gets (dropped, partly, worca), one per answer. */
export function planLines(answers, { prefix = '' } = {}) {
  return (answers || []).filter((a) => a.answer === 'dropped' || a.answer === 'partly' || a.answer === 'worca')
    .map((a) => `${prefix}${a.field}: ${a.answer}${a.how ? ` — ${a.how}` : a.why ? ` — ${a.why}` : ''}`);
}

/** The rule texts of `request.rules` that got `answer`. */
export const rulesAnswered = (request, answers, answer) => (answers || [])
  .filter((a) => a.answer === answer && /^rules\[\d+\]$/.test(a.field))
  .map((a) => request.rules[Number(a.field.slice(6, -1))]?.text).filter((t) => typeof t === 'string').map((t) => t.trim());

/**
 * The plan of a partial request (only its rules and MCP servers, say) on `harness`: the run-start gate's question,
 * asked before any step exists. `adapterOf(harness)` gives the adapter (engines/index.mjs getEngine).
 */
export function planFor(harness, partial, ctx = {}, { adapterOf }) {
  const request = makeRequest({ ...partial, harness });
  const adapter = adapterOf(harness);
  if (!adapter || typeof adapter.plan !== 'function') return checkPlan(request, []);
  return checkPlan(request, adapter.plan(request, ctx));
}

// ── building an adapter's plan ───────────────────────────────────────────────

/** The answer for a field a harness does not hold, by field: a plan names the fields (its spec's `notHeld`), the words
 *  are shared so every harness says the same thing. */
export const NOT_HELD = Object.freeze({
  'session.resume': Object.freeze({ answer: 'dropped', how: 'it cannot resume: the step starts fresh' }),
  'task.instructions': Object.freeze({ answer: 'worca', how: 'folded into the prompt behind a delimiter' }),
  'model.effort': Object.freeze({ answer: 'dropped', how: 'it takes no effort setting' }),
  'delegation.agents': Object.freeze({ answer: 'dropped', how: 'it runs no sub-agents' }),
  'access.subagents': Object.freeze({ answer: 'dropped', how: 'it runs no sub-agents' }),
  'context.skills': Object.freeze({ answer: 'dropped', how: 'it loads no skill folders' }),
  'delegation.sharedInstructions': Object.freeze({ answer: 'dropped', how: 'its sub-agents get no shared instructions' }),
  'limits.turns': Object.freeze({ answer: 'worca', how: "worca counts the main agent's tool calls and stops the step past the cap" }),
});

/** A rule answer for a harness that holds no permission rule at all. */
export const NO_RULE = Object.freeze({ answer: 'dropped', how: 'it holds no permission rule' });

/** Fields only Claude Code reads (its flags): another harness drops them. */
const CLAUDE_ONLY = Object.freeze({
  'session.persist': 'it keeps its own session transcript',
  'observe.partialText': 'it streams no partial text',
  'observe.subagentText': "it forwards no sub-agent's text",
  'task.instructionsMode': "it has no system prompt of its own to replace: worca's is added",
  'context.memoryLoads': 'it reports no memory loads',
});

/**
 * An adapter's answers: the fields it does not hold (`notHeld`, answered as NOT_HELD says), its rule plan and its MCP
 * problems; `over` answers a field its own way (a function of the request, or an answer object, or null to leave the
 * field to the defaults). A field it names nowhere is held.
 * @param {object} request
 * @param {{name:string, claudeFlags?:boolean, notHeld?:string[], ruleAnswers?:(rules:object[])=>Array<{answer:string, how?:string}>,
 *   mcpAnswers?:(servers:object[], ctx:object)=>Array<{answer:string, how?:string, why?:string}>, reportsCost:boolean,
 *   over?:Record<string, (request:object, ctx:object)=>(object|null)>}} spec
 * @param {object} ctx
 */
export function adapterPlan(request, spec, ctx = {}) {
  const { notHeld = [], ruleAnswers, mcpAnswers, reportsCost, over = {}, claudeFlags = false } = spec;
  const out = [];
  const add = (field, answer, extra = {}) => out.push({ field, answer, ...extra });
  const claude = claudeFlags;   // the harness reads Claude Code's own flags (the file limits, the session transcript, …)
  for (const field of setFields(request)) {
    if (Object.hasOwn(over, field.replace(/\[\d+\]$/, '[]'))) {
      const a = over[field.replace(/\[\d+\]$/, '[]')](request, ctx, field);
      if (a) { add(field, a.answer, { ...(a.how ? { how: a.how } : {}), ...(a.why ? { why: a.why } : {}) }); continue; }
    }
    if (/^rules\[\d+\]$/.test(field) || /^access\.mcp\.servers\[\d+\]$/.test(field)) continue;   // answered below, all at once
    if (!claude && Object.hasOwn(CLAUDE_ONLY, field)) { add(field, 'dropped', { how: CLAUDE_ONLY[field] }); continue; }
    if (!claude && field === 'workspace.fileLimits') { add(field, 'refused', { why: 'its file limits are a Claude Code hook; another harness would run the call unguarded' }); continue; }
    if (field === 'limits.spendUsd' && !claude) {
      add(field, reportsCost ? 'worca' : 'dropped', { how: reportsCost ? "worca's own cost limits count its spend" : 'it reports no cost, so no cap can count its spend' });
      continue;
    }
    if (notHeld.includes(field) && Object.hasOwn(NOT_HELD, field)) {
      add(field, NOT_HELD[field].answer, { how: NOT_HELD[field].how });
      continue;
    }
    add(field, 'held');
  }
  const rules = Array.isArray(request.rules) ? request.rules : [];
  if (rules.length) {
    const answers = ruleAnswers ? ruleAnswers(rules) : rules.map(() => ({ answer: 'held' }));
    rules.forEach((_, i) => { if (!out.some((a) => a.field === `rules[${i}]`)) out.push({ field: `rules[${i}]`, ...answers[i] }); });
  }
  const servers = Array.isArray(request.access?.mcp?.servers) ? request.access.mcp.servers : [];
  if (servers.length) {
    const answers = mcpAnswers ? mcpAnswers(servers, ctx) : servers.map(() => ({ answer: 'held' }));
    servers.forEach((_, i) => out.push({ field: `access.mcp.servers[${i}]`, ...answers[i] }));
  }
  return out;
}

/** Rule answers from an adapter's rule lists (enforced / partial / unenforced texts, the old helpers' shape). */
export function ruleAnswersFrom(rules, { partial = [], unenforced = [] }, { partialHow = '', droppedHow = 'it cannot hold this rule' } = {}) {
  // The adapters list a rule's trimmed text; a hand-edited rule may carry a stray space or tab around it.
  const listed = (list, r) => list.includes(r.text) || list.includes(String(r.text).trim());
  return rules.map((r) => (listed(unenforced, r) ? { answer: 'dropped', how: droppedHow }
    : listed(partial, r) ? { answer: 'partly', how: partialHow } : { answer: 'held' }));
}

/** MCP server answers from an adapter's `unattachableMcp` problems ({name, reason}). */
export function mcpAnswersFrom(servers, problems, describe) {
  const by = new Map((problems || []).map((p) => [p.name, p.reason]));
  return servers.map((s) => (by.has(s.name) ? { answer: 'dropped', how: describe(by.get(s.name)) } : { answer: 'held' }));
}

/**
 * The run-start gate's question about one rule set on `harness`, from its plan: which deny rules it cannot hold
 * (`unenforced`, run only with a person's consent) and which it holds only in part (`partial`), as their texts in
 * the rules' order. Claude Code holds them all.
 * @param {string} harness
 * @param {{deny?:string[]}|null|undefined} permissionRules  Claude Code's form (the gate's)
 * @param {{adapterOf:(name:string)=>object, ctx?:object}} o
 */
export function ruleGate(harness, permissionRules, { adapterOf, ctx = {} }) {
  const deny = Array.isArray(permissionRules?.deny) ? permissionRules.deny.filter((r) => typeof r === 'string') : [];
  if (!harness || factsOf(harness)?.rules === 'all' || !deny.length) return { unenforced: [], partial: [] };
  const request = makeRequest({ harness, rules: deny.map((text) => ruleFromClaude(text)) });
  const answers = planFor(harness, { rules: request.rules }, ctx, { adapterOf });
  return { unenforced: rulesAnswered(request, answers, 'dropped'), partial: rulesAnswered(request, answers, 'partly') };
}
