// src/core/design/spawn-options.mjs
// How a Design agent is spawned (SPEC C-3): the step request for one lead or builder process, its model and
// effort, and its deny rules (the builder caps are limits.mjs's, P8). Design has no spending limit of its own (M13): `maxBudgetUsd` is
// whatever the caller computed from worca's limits, or null. P8: the design's engine, by its `DESIGN_ENGINES` row. Off
// the hook row there is no write guard, extra folder, budget flag, tool list or partial stream (C-3, L8.26): the cwd
// holds the writes and git stays off; a builder reads its `.ctx` copies. A Design agent has what a workflow agent
// has, the shell included, plus the web: it reads the picked project, copies its pictures, and the lead starts the
// product to shoot its screens. Nothing is denied but the build's own rules (the read denies, a project's guardrails).
// Import cycle (spawn-options → engines → build → spawn-options): imports are read inside functions only, and
// read-bundle.mjs is never imported here (it would pull the assembler into the cycle).

import { join } from 'node:path';
import { probesSignIn } from '../../shared/harness/index.mjs';
import { ASK_DENY_RULES } from '../ask/deny-rules.mjs';
import { mockEnabled } from '../engines/mock.mjs';
import { makeRequest } from '../harness/request.mjs';
import { accessFromLegacy } from '../harness/access.mjs';
import { rulesFromClaude } from '../harness/rules.mjs';
import { gatewayConnectionFor } from '../harness/connection.mjs';
import { resolveModelEnv, claudeAuthForRoles } from '../config.mjs';
import { defaultGuardrailSetId, readGuardrailSet } from '../guardrail-store.mjs';
import { designModelsSetting } from '../settings.mjs';
import { guardrailsToPermissionRules } from '../guardrails.mjs';
import { resolveJobModel } from '../model-roles.mjs';
import { jobRow } from '../../shared/model-jobs.mjs';
import { designEngineRow } from './engines.mjs';
import { builderWriteDirs, designRoot, designWorkDir, leadWriteDirs, sectionDir } from './paths.mjs';
import { builderSystemPrompt, leadSystemPrompt } from './prompts.mjs';

/** Lead and builder tools: files, the shell and the web (docs/design.md "What the agents can use"). No MCP, skills
 *  or Agent. */
export const DESIGN_TOOLS = Object.freeze(['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep', 'WebSearch', 'WebFetch']);
/** `maxTurns` per `<role>:<stage>` (C-3): backstops against an agent stuck in a loop, not the size of the job. With no
 *  per-run cost limit set nothing else stops a looping process, but normal work must never reach them: a change lead
 *  that edits the shared files one `Edit` a turn used all of an earlier 20 (#1707). Each sits far above the stage's
 *  normal work, the plan stage highest (it looks through the project, copies its pictures, starts the product and
 *  shoots its screens). A rework or a retry of a section runs as its section's stage: `builder:first`, or
 *  `builder:change` in a change round. */
export const DESIGN_MAX_TURNS = Object.freeze({ 'lead:plan': 150, 'builder:first': 60, 'lead:integrate': 120, 'lead:change': 100, 'builder:change': 50 });


/** The mock role a process plays: the lead's integrate pass is its own role. */
function mockRole(role, stage) {
  if (role === 'builder') return 'design-builder';
  return stage === 'integrate' ? 'design-integrate' : 'design-lead';
}

/**
 * The step request for one Design process; `ctx.kind` is the design's kind (default `web`), `ctx.row` the
 * engine's `DESIGN_ENGINES` row (default `designEngineRow(ctx.engine)`), `ctx.bridgedInfo` a bridged model's
 * `bridgedModelInfo`, whose `excludeTools` are withheld, `ctx.pictures` (a lead only) whether its round can
 * have pictures made: it changes the lead's system prompt and nothing else (no env, no setting); `ctx.sound` (a lead
 * only, `true` for a video whose film has sound) likewise changes only the lead's system prompt. Throws for an engine
 * Design refuses, for an unknown role and stage, for a bad design or section id, and (through `resolveModelEnv`,
 * `errorClass:'auth'`) for a bridged model whose provider is not ready.
 * @returns {Readonly<object>}
 */
export function designSpawnRequest(ctx) {
  const { role, stage, engine = 'claude', kind, agentId, buildId, designId, sectionId, projectDir, prompt, model, effort,
    resumeSessionId, maxBudgetUsd, denyRules, signal, onEvent, mock } = ctx;
  const row = ctx.row ?? designEngineRow(engine);
  if (row.gate === 'refused') throw new Error(`design: engine ${engine} does not run Design`);
  const maxTurns = DESIGN_MAX_TURNS[`${role}:${stage}`];
  if (!maxTurns) throw new Error(`design: no agent runs as ${role}:${stage}`);
  const builder = role === 'builder';
  const hooked = row.confine === 'hook';
  const work = designWorkDir(designId);
  const cwd = builder ? sectionDir(designId, sectionId) : work;
  // The design's kind (`web` when absent) picks the system prompt: a deck or a video swaps P2's bands for its own block.
  // A builder off the hook row reads its `.ctx` copies (L8.7), staged by the build before each process. A lead whose
  // round can have pictures made (`ctx.pictures`) reads the Made pictures rules; a video lead whose film has sound
  // (`ctx.sound`) reads the Sound rules after them, last. A builder reads neither.
  const system = builder
    ? builderSystemPrompt({ kind, readRoot: hooked ? undefined : join(cwd, '.ctx') })
    : leadSystemPrompt({ kind, pictures: Boolean(ctx.pictures), sound: ctx.sound === true });
  const excluded = ctx.bridgedInfo?.excludeTools;
  const withheld = Array.isArray(excluded) && excluded.length ? [...excluded] : undefined;
  const deny = rulesFromClaude({ deny: [...new Set(denyRules || [])] });
  // Resolved first on every engine (a bridged model whose provider is not ready throws here). An engine other than
  // Claude Code on a gateway model carries its connection in place of that env (harness/connection.mjs).
  const modelEnv = resolveModelEnv(model, { tag: agentId });
  const connection = gatewayConnectionFor(model, engine, { tag: agentId });
  return makeRequest({
    harness: engine,
    // parseMarkers keeps the first MOCK_ROLE it sees, so the marker leads and no later line can override it.
    task: { instructions: mockEnabled({ mock }) ? `MOCK_ROLE: ${mockRole(role, stage)}\n${system}` : system, prompt },
    // Claude only: its write hook (the write guard) and extra folders. Off the hook row the cwd holds the writes, and
    // git never runs in the design's folders (Gemini and Cursor would, L8.26).
    workspace: hooked
      ? { cwd, dirs: projectDir ? [work, projectDir] : [work], fileLimits: { writeOnly: builder ? builderWriteDirs(designId, sectionId) : leadWriteDirs(designId) } }
      : { cwd, git: false },
    access: accessFromLegacy({ allowedTools: [...DESIGN_TOOLS], tools: hooked ? [...DESIGN_TOOLS] : undefined, strictMcpConfig: true }),
    rules: deny.rules,
    model: { id: model, effort, env: connection ? undefined : modelEnv, connection },
    ...(resumeSessionId ? { session: { resume: resumeSessionId } } : {}),
    // Claude only: its budget flag. Design has no spending limit of its own (M13): whatever the caller computed, or null.
    limits: { turns: maxTurns, ...(hooked ? { spendUsd: maxBudgetUsd ?? null } : {}) },
    isolation: { cleanEnv: true, envAllow: [], runAs: 'agent' },
    // Claude only: its partial stream.
    observe: { onEvent, ...(hooked ? { partialText: true } : {}) },
    control: { signal },
    billing: { kind: 'phase', runId: buildId },
    extras: {
      claude: {
        permissionMode: 'acceptEdits',
        toolLists: { allowed: [...DESIGN_TOOLS], ...(hooked ? { offered: [...DESIGN_TOOLS] } : {}), ...(withheld ? { withheld } : {}) },
        settingSources: ['project'],
        disableSlashCommands: true,
        // C1: no CLAUDE.md under the design library loads as instructions, whoever put it there (the write guard refuses
        // agents one; a kit or an attachment could still carry it). Absolute globs with forward slashes, as the CLI matches.
        extraSettings: { autoMemoryEnabled: false, claudeMdExcludes: [`${designRoot().replaceAll('\\', '/')}/**`] },
        ...(deny.claude !== undefined ? { permissionRules: deny.claude } : {}),
      },
    },
    ...(mock ? { test: { mock: true } } : {}),
  });
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** A stored `{model, effort?}` pick with a model, else null. */
const pickOf = (v) => (isObj(v) && typeof v.model === 'string' && v.model.trim()
  ? { model: v.model.trim(), effort: typeof v.effort === 'string' && v.effort ? v.effort : null } : null);

// The job resolver's source words, as Design names them.
const DESIGN_SOURCE = Object.freeze({ explicit: 'design', slot: 'setting', role: 'role', 'worca-default': 'role' });
/**
 * Who picks the model of a lead (the main agent) or a builder (a section's agent): the Design jobs of the job resolver
 * (model-jobs.mjs `designLead` / `designBuilder`): the design's own pick (`design.models.lead|builder`, its composer's
 * pills), the Models page's Design pick for the engine (`designModels`), the model role (Deep thinking / Everyday
 * tasks), Worca's role default, else the engine's default model. An unset effort is `high` for a lead and `medium` for
 * a builder. Never throws: nothing can run (Claude Code signed out, nothing set) gives `refusal`, which the async
 * gates (designRoleRefusal) turn into a 409.
 * @param {'lead'|'builder'} role
 * @param {{ engine?: string, design?: { models?: object|null }|null, settings?: () => object }} [opts]
 * @returns {{ model: string|null, effort: string, source: 'design'|'setting'|'role'|'default', refusal?: object }}
 */
export function designModelPick(role, { engine = 'claude', design = null, settings = designModelsSetting } = {}) {
  const lead = role === 'lead';
  const key = lead ? 'lead' : 'builder';
  let stored = null;
  try { stored = pickOf(settings()?.[engine]?.[key]); } catch { stored = null; }
  const job = lead ? 'designLead' : 'designBuilder';
  const p = resolveJobModel(job, { engine, explicit: pickOf(design?.models?.[key]), own: stored ?? null });
  // "Let <tool> decide" names no model, but the lead and builders keep their own effort (the job table's).
  return { model: p.model ?? null, effort: p.effort ?? jobRow(job).effort, source: DESIGN_SOURCE[p.source] || 'default', ...(p.refusal ? { refusal: p.refusal } : {}) };
}

/** Reads Claude Code's sign-in into the role memo, so a sync pick after it sees a definite state. */
export async function warmDesignAuth(engine = 'claude') {
  if (probesSignIn(engine)) { try { await claudeAuthForRoles(); } catch { /* unknown: Worca's default applies */ } }
}
/** The refusal of a design whose lead or builder has no model, from the sync picks (the memo as it is), else null. */
export function designRoleRefusalNow({ engine = 'claude', design = null } = {}) {
  for (const role of ['lead', 'builder']) {
    const r = designModelPick(role, { engine, design }).refusal;
    if (r) return r;
  }
  return null;
}
/** The refusal of a Design start or Continue whose lead or builder has no model (the async gate: the Claude sign-in is
 *  read first), else null. */
export async function designRoleRefusal({ engine = 'claude', design = null } = {}) {
  await warmDesignAuth(engine);
  return designRoleRefusalNow({ engine, design });
}

/**
 * The model and effort a lead or a builder of `design` runs on (designModelPick without its source). Unset everywhere
 * gives Worca's role default (#1450); `model: null` (the CLI default) only where the tool decides.
 */
export function resolveDesignModel(role, { engine = 'claude', design = null } = {}) {
  const { model, effort } = designModelPick(role, { engine, design });
  return { model, effort };
}

/**
 * Deny rules for a Design process: Ask's read denies always (never its tool denies: agents must write), plus the
 * default guardrail set's rules when a project is given (L2.16). Permissive has no rules. No rule appears twice.
 */
export async function designDenyRules({ projectDir } = {}) {
  const rules = ASK_DENY_RULES.filter((r) => r.startsWith('Read('));
  if (projectDir) {
    const set = await readGuardrailSet(defaultGuardrailSetId());
    rules.push(...(guardrailsToPermissionRules(set?.settings)?.deny ?? []));
  }
  return [...new Set(rules)];
}
