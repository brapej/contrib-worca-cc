// src/core/harness/rules.mjs — guardrail deny rules in worca's own form (the harness contract, plans/harness-contract-
// design.md C1). A rule says what it denies, where it came from, and keeps its original text, so a harness that takes
// Claude Code's format gets it back unchanged and every other harness reads the structured fields instead of parsing.
//   { deny: 'command', prefix: ['git','push'], origin, text: 'Bash(git push:*)' }   prefix [] = every command (`Bash`)
//   { deny: 'path', op: 'read'|'write', glob, origin, text }                        glob null = every path (`Edit`)
//   { deny: 'mcp', server, tool?, origin, text }
//   { deny: 'web', tool: 'search'|'fetch', domain?, origin, text }
//   { deny: 'other', origin, text }      anything else, kept as written
// `origin`: 'set' (the guardrail set), 'project' (the project's own settings), 'floor' (worca's own, never judged).
// Pure: no fs, no imports.

export const RULE_KINDS = Object.freeze(['command', 'path', 'mcp', 'web', 'other']);
export const RULE_ORIGINS = Object.freeze(['set', 'project', 'floor']);

const MCP_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** A deny rule's command prefix (`Bash(git push)`, `Bash(git push:*)`, `Bash(npm run *)`), or null when it is
 *  not a plain command prefix (a glob or quote inside, or not a Bash rule). */
export function bashPrefix(rule) {
  const m = /^Bash\((.+)\)$/.exec(String(rule).trim());
  if (!m) return null;
  const body = m[1].trim().replace(/(?::\*| \*)$/, '').trim();
  if (!body || /[*?"'`$\\()|;&<>]/.test(body)) return null;
  return body.split(/\s+/);
}

/** A deny rule's MCP target: `{server}` for a whole server (`mcp__pg`, `mcp__pg__*`), `{server, tool}` for one tool
 *  (`mcp__pg__drop`), or null when it is not an MCP rule or names its tool by a glob. */
export function mcpTarget(rule) {
  const m = /^mcp__([A-Za-z0-9_-]+?)(?:__(.+))?$/.exec(String(rule).trim());
  if (!m || !MCP_NAME_RE.test(m[1])) return null;
  if (m[2] === undefined || m[2] === '*') return { server: m[1] };
  return /^[A-Za-z0-9_.-]+$/.test(m[2]) ? { server: m[1], tool: m[2] } : null;
}

const PATH_OPS = Object.freeze({ Read: 'read', Edit: 'write', Write: 'write', MultiEdit: 'write', NotebookEdit: 'write' });

/** One Claude Code deny rule in worca's form. Never throws: an unknown shape is `other`. */
export function ruleFromClaude(text, origin = 'set') {
  const t = String(text);
  const bare = t.trim();
  if (bare === 'Bash') return { deny: 'command', prefix: [], origin, text: t };
  if (Object.hasOwn(PATH_OPS, bare)) return { deny: 'path', op: PATH_OPS[bare], glob: null, origin, text: t };
  const web = /^Web(Fetch|Search)(?:\((?:domain:)?(.*)\))?$/.exec(bare);
  if (web) return { deny: 'web', tool: web[1] === 'Fetch' ? 'fetch' : 'search', ...(web[2] !== undefined ? { domain: web[2] } : {}), origin, text: t };
  const prefix = bashPrefix(t);
  if (prefix) return { deny: 'command', prefix, origin, text: t };
  const mcp = mcpTarget(t);
  if (mcp) return { deny: 'mcp', ...mcp, origin, text: t };
  const p = /^([A-Za-z]+)\((.+)\)$/.exec(t.trim());
  if (p && Object.hasOwn(PATH_OPS, p[1])) return { deny: 'path', op: PATH_OPS[p[1]], glob: p[2].trim(), origin, text: t };
  return { deny: 'other', origin, text: t };
}

/**
 * A Claude Code `permissionRules` object as worca's rules: its deny list, in order, with their origin; plus what is not
 * a deny rule (`allow`, `ask`, any other key), kept as written for Claude Code alone, and the key order.
 * @param {{deny?:string[], allow?:string[], ask?:string[]}|undefined|null} permissionRules
 * @param {{origins?:Record<string,string>}} [o]  origins: a rule text's origin when known ('set' otherwise)
 * @returns {{rules:object[]|undefined, claude:object|undefined}}  `claude` is undefined when nothing but deny rules
 *   was given; `rules` is undefined when `permissionRules` was absent
 */
export function rulesFromClaude(permissionRules, { origins = {} } = {}) {
  if (permissionRules === undefined) return { rules: undefined, claude: undefined };
  if (permissionRules === null || typeof permissionRules !== 'object' || Array.isArray(permissionRules)) {
    return { rules: [], claude: { raw: permissionRules } };
  }
  const deny = Array.isArray(permissionRules.deny) ? permissionRules.deny : null;
  const rules = (deny || []).map((t) => ruleFromClaude(t, origins[t] || 'set'));
  const rest = {};
  for (const [k, v] of Object.entries(permissionRules)) if (k !== 'deny') rest[k] = v;
  const keys = Object.keys(permissionRules);
  const plain = keys.length === 1 && keys[0] === 'deny' && deny;
  return { rules, claude: plain ? undefined : { rest, keys, ...(deny ? {} : { noDeny: true, denyValue: permissionRules.deny }) } };
}

/**
 * Claude Code's `permissionRules` from worca's rules and the Claude-only rest: the inverse of rulesFromClaude, the same
 * keys in the same order, each deny rule as its original text.
 */
export function claudeRulesFrom(rules, claude) {
  if (rules === undefined && claude === undefined) return undefined;
  if (claude && Object.hasOwn(claude, 'raw')) return claude.raw;
  const deny = (rules || []).map((r) => r.text);
  if (!claude) return { deny };
  const out = {};
  for (const k of claude.keys) out[k] = k === 'deny' ? (claude.noDeny ? claude.denyValue : deny) : claude.rest[k];
  if (!claude.keys.includes('deny') && deny.length) out.deny = deny;
  return out;
}

/** The deny rule texts of one kind (a plan's question: which rules can this harness hold?). */
export const rulesOfKind = (rules, kind) => (rules || []).filter((r) => r.deny === kind);
