// src/core/harness/access.mjs — what an agent may do, said once for every harness (the harness contract, C1).
//   level: 'locked' (worca's own tools only: a chat, a helper over untrusted text), 'read' (no writes, no shell that
//          could write), 'write' (the default: the step's folders)
//   shell, search, web, subagents, skills: whether each kind of tool is offered (derived from Claude Code's tool lists
//          when a caller still names them)
//   mcp: { servers: [{name, def, required}], grants: [{server, tool?, text}], only: bool, configPath }
// Until every caller speaks this form, the two older dialects map onto it here: `sandbox` + `askLockdown` (the other
// harnesses) and Claude Code's tool lists (`allowedTools`, `tools`, `disallowedTools`), which ride along unchanged in
// `extras.claude.toolLists` for the one harness that reads them. Pure but for `mcpServersOf`, which reads one file.
import { readFileSync } from 'node:fs';

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** The servers of an MCP config file, read once; undefined when there is none or it cannot be read (the adapter says why). */
export function mcpServersOf(path) {
  if (typeof path !== 'string' || !path) return undefined;
  try {
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    const servers = doc && isPlain(doc.mcpServers) ? doc.mcpServers : null;
    return servers ? Object.entries(servers).map(([name, def]) => ({ name, def })) : undefined;
  } catch { return undefined; }
}

export const ACCESS_LEVELS = Object.freeze(['locked', 'read', 'write']);

const SHELL = new Set(['Bash', 'BashOutput', 'KillShell', 'KillBash']);
const SEARCH = new Set(['Read', 'Grep', 'Glob', 'LS']);
const WEB = new Set(['WebFetch', 'WebSearch']);
const SUBAGENTS = new Set(['Agent', 'Task']);
const SKILLS = new Set(['Skill']);

/** Whether a tool list (allowed or offered) holds a tool of `set`. A missing list says nothing (null). */
const offers = (list, set) => (Array.isArray(list) ? list.some((t) => set.has(String(t).replace(/\(.*$/, ''))) : null);

/** An MCP grant (`mcp__server` or `mcp__server__tool`) as `{server, tool?, text}`; an unparsable one keeps its text only. */
export function grantFromClaude(text) {
  const m = /^mcp__([A-Za-z0-9_-]+?)(?:__(.+))?$/.exec(String(text));
  return m ? { server: m[1], ...(m[2] !== undefined ? { tool: m[2] } : {}), text: String(text) } : { text: String(text) };
}

/**
 * The neutral access of a call given in the older options. Precedence: `askLockdown` gives `locked`, else
 * `sandbox:'read-only'` gives `read`, else `write`. A `sandbox` value the level does not imply is kept as written
 * (`sandbox`), so the older options come back exactly.
 * @returns {object|undefined} undefined when the call said nothing about access at all
 */
export function accessFromLegacy({ askLockdown, sandbox, allowedTools, tools, mcpConfigPath, mcpServerGrants, strictMcpConfig, mcpServers } = {}) {
  const level = askLockdown ? 'locked' : sandbox === 'read-only' ? 'read' : 'write';
  // The switches say which tools are OFFERED: Claude Code's `tools` list (`allowedTools` only approves some of them,
  // and a call that offers no list gets the CLI's own set, which says nothing here).
  const switches = {};
  if (Array.isArray(tools)) {
    Object.assign(switches, { shell: offers(tools, SHELL), search: offers(tools, SEARCH), web: offers(tools, WEB), subagents: offers(tools, SUBAGENTS), skills: offers(tools, SKILLS) });
  }
  const mcp = {};
  if (mcpConfigPath !== undefined) mcp.configPath = mcpConfigPath;
  if (mcpServers !== undefined) mcp.servers = mcpServers;
  if (mcpServerGrants !== undefined) mcp.grants = Array.isArray(mcpServerGrants) ? mcpServerGrants.map(grantFromClaude) : mcpServerGrants;
  if (strictMcpConfig !== undefined) mcp.only = strictMcpConfig;
  const impliedSandbox = level === 'write' ? undefined : 'read-only';
  return {
    level,
    ...switches,
    ...(Object.keys(mcp).length ? { mcp } : {}),
    // The older form, when the level does not say it: a lockdown with no sandbox named, or another sandbox value.
    ...(sandbox !== impliedSandbox ? { sandbox: sandbox === undefined ? null : sandbox } : {}),
    ...(askLockdown !== undefined && askLockdown !== true && askLockdown !== false ? { lockdownValue: askLockdown } : {}),
    ...(askLockdown === false ? { lockdownValue: false } : {}),
  };
}

/** The lockdown an access stands for, as an adapter's `askLockdown` reads it: truthy exactly when its level is `locked`;
 *  the value a caller gave (a harness's own lockdown flags) when there was one. Undefined for no access. */
export function lockdownOf(access) {
  if (!access) return undefined;
  if (Object.hasOwn(access, 'lockdownValue')) return access.lockdownValue;
  return access.level === 'locked' ? true : undefined;
}

/** The sandbox an access stands for, as an adapter's `sandbox` reads it: the one it names (null: none), else
 *  `read-only` for any level but `write`. Undefined for no access. */
export function sandboxOf(access) {
  if (!access) return undefined;
  if (Object.hasOwn(access, 'sandbox')) return access.sandbox === null ? undefined : access.sandbox;
  return access.level === 'write' ? undefined : 'read-only';
}

/** The older options back from neutral access: `{askLockdown?, sandbox?, mcpConfigPath?, mcpServerGrants?, strictMcpConfig?}`. */
export function legacyFromAccess(access) {
  if (!access) return {};
  const out = {};
  const askLockdown = lockdownOf(access);
  if (access.level === 'locked' || Object.hasOwn(access, 'lockdownValue')) out.askLockdown = askLockdown;
  const sandbox = sandboxOf(access);
  if (sandbox !== undefined) out.sandbox = sandbox;
  const mcp = access.mcp || {};
  if (Object.hasOwn(mcp, 'configPath')) out.mcpConfigPath = mcp.configPath;
  if (Object.hasOwn(mcp, 'grants')) out.mcpServerGrants = Array.isArray(mcp.grants) ? mcp.grants.map((g) => g.text) : mcp.grants;
  if (Object.hasOwn(mcp, 'only')) out.strictMcpConfig = mcp.only;
  return out;
}

/** Whether a call may write at all (a plan's question). */
export const mayWrite = (access) => !access || access.level === 'write';
