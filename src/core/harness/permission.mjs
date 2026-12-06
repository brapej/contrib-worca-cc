// src/core/harness/permission.mjs — worca's own answer when a harness asks before a tool call (the harness contract,
// step 11: Gemini CLI over ACP asks through session/request_permission). From the step request's neutral rules
// (harness/rules.mjs) and access (harness/access.mjs), never from a harness's own rule format.
//   decide(rules, access, toolCall) → { allow, reason, rule? }
// toolCall: ACP's { kind, title, rawInput }. Kinds: execute (a command), edit / delete / move (a write), read / search (a
// read), fetch (the web), think, other (an MCP tool, named in the title).
//   - access 'locked' (a chat): only MCP tools; the harness's own tools are off.
//   - access 'read': no command and no write.
//   - then the deny rules: a command whose words start with a rule's prefix (each part of a chained command checked);
//     a path under a rule's glob for its operation; a web fetch or search (and its domain); an MCP server or tool.
//   A rule worca cannot read (`deny: 'other'`) decides nothing here.
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';

const KIND_ACTION = Object.freeze({ execute: 'command', edit: 'write', delete: 'write', move: 'write', read: 'read', search: 'read', fetch: 'web', think: 'none' });

const str = (v) => (typeof v === 'string' ? v : '');

/** The parts of a command line, split at && || ; | (no quoting rules: a part that hides a prefix in quotes still splits). */
export function commandParts(command) {
  return str(command).split(/&&|\|\||[;|\n]/).map((p) => p.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length);
}

/** A rule's path glob as a test: `**` any depth, `*` within one folder, `~` the home folder, `//x` an absolute path,
 *  `./x` under `cwd`, and a glob with no slash (`.env*`, `*.pem`) a file name at any depth. */
export function globTest(glob, { cwd = '' } = {}) {
  let g = str(glob).replace(/^~(?=\/|$)/, homedir());
  if (g.startsWith('//')) g = g.slice(1);
  else if (cwd && g.startsWith('./')) g = `${cwd.replace(/\/+$/, '')}/${g.slice(2)}`;
  const atAnyDepth = !g.includes('/');
  const re = g.split(/(\*\*\/?|\*|\?)/).map((part) => {
    if (part === '**' || part === '**/') return '.*';
    if (part === '*') return '[^/]*';
    if (part === '?') return '[^/]';
    return part.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }).join('');
  const rx = new RegExp(`^${atAnyDepth ? '(?:.*/)?' : ''}${re}$`);
  // A folder glob ("/etc/**" or "/etc/") holds every file under it.
  return (path) => rx.test(path) || (/\/\*\*$/.test(g) && path === g.slice(0, -3));
}

/** The MCP server and tool a tool call names: `mcp__server__tool`, `mcp_server_tool`, or "tool (server MCP Server)". */
export function mcpCallOf(toolCall) {
  const t = str(toolCall?.title);
  let m = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_.-]+)/.exec(t);
  if (m) return { server: m[1], tool: m[2] };
  m = /^(\S+)\s+\(([A-Za-z0-9_-]+) MCP Server\)/.exec(t);
  if (m) return { server: m[2], tool: m[1] };
  return null;
}

function pathOf(input, cwd = '') {
  const p = str(input?.file_path) || str(input?.absolute_path) || str(input?.path) || str(input?.dir_path);
  const home = p ? p.replace(/^~(?=\/|$)/, homedir()) : '';
  // A relative path is the harness's own cwd's.
  return home && cwd && !isAbsolute(home) ? resolve(cwd, home) : home;
}

function domainOf(url) {
  try { return new URL(str(url)).hostname.toLowerCase(); } catch { return ''; }
}

/** Does `rule` deny `call` ({ action, words, path, op, web, domain, mcp })? */
function denies(rule, call, cwd = '') {
  switch (rule?.deny) {
    case 'command':
      if (call.action !== 'command') return false;
      return call.parts.some((w) => rule.prefix.length <= w.length && rule.prefix.every((x, i) => x === w[i]));
    case 'path':
      if (call.action !== 'read' && call.action !== 'write') return false;
      if ((rule.op === 'write' || rule.op === 'edit') ? call.action !== 'write' : call.action !== 'read') return false;
      return rule.glob == null || (!!call.path && globTest(rule.glob, { cwd })(call.path));
    case 'web':
      if (call.action !== 'web') return false;
      if (rule.tool && rule.tool !== call.web) return false;
      return rule.domain === undefined || (!!call.domain && (call.domain === rule.domain || call.domain.endsWith(`.${rule.domain}`)));
    case 'mcp':
      if (!call.mcp) return false;
      return call.mcp.server === rule.server && (rule.tool === undefined || rule.tool === call.mcp.tool);
    default:
      return false;
  }
}

/**
 * Allow or deny one tool call the harness asked about.
 * @param {object[]|undefined} rules  the request's `rules`
 * @param {{level?:string}|undefined} access  the request's `access`
 * @param {{kind?:string, title?:string, rawInput?:object}} toolCall
 * @param {{cwd?:string}} [where]  the harness's working folder: `./x` rules and relative paths are read against it
 * @returns {{allow:boolean, reason:string, rule?:string}}
 */
export function decide(rules, access, toolCall, { cwd = '' } = {}) {
  const input = toolCall?.rawInput && typeof toolCall.rawInput === 'object' ? toolCall.rawInput : {};
  const mcp = mcpCallOf(toolCall);
  const kind = str(toolCall?.kind);
  const action = mcp ? 'mcp' : (KIND_ACTION[kind] || (str(input.command) ? 'command' : 'other'));
  const webSearch = action === 'read' && /web.?search|google/i.test(str(toolCall?.title));
  const call = {
    action: webSearch ? 'web' : action,
    parts: commandParts(input.command),
    path: pathOf(input, cwd),
    web: webSearch ? 'search' : 'fetch',
    domain: domainOf(input.url || input.uri),
    mcp,
  };
  const level = access?.level || 'write';
  if (level === 'locked' && call.action !== 'mcp' && call.action !== 'none') return { allow: false, reason: 'a locked-down call uses no tool of the harness\'s own' };
  if (level === 'read' && (call.action === 'command' || call.action === 'write')) return { allow: false, reason: `read-only access: no ${call.action === 'command' ? 'command' : 'write'}` };
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (denies(rule, call, cwd)) return { allow: false, reason: `denied by ${rule.text || rule.deny}`, rule: rule.text };
  }
  return { allow: true, reason: 'no rule denies it' };
}
