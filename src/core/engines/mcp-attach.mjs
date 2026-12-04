// src/core/engines/mcp-attach.mjs — why a harness cannot attach an MCP server, in words: the reasons an adapter's
// `unattachableMcp` gives (engines/index.mjs), grouped for the run log, the plans and Chat's MCP notes.

/** Why an engine cannot attach an MCP server, as an adapter's `unattachableMcp` gives it (engines/index.mjs). */
export const MCP_NAME_RULE = 'only letters, digits, _ and -, at most 64 characters';
const MCP_REASON_ORDER = ['remote', 'name', 'incomplete'];
const mcpReasonText = (reason, engine) => (reason === 'remote' ? `remote, and ${engine} attaches stdio servers only`
  : reason === 'name' ? `a name ${engine} cannot use (${MCP_NAME_RULE})` : 'no command and no url');

/** `{name, reason}` entries from an adapter's `unattachableMcp`, grouped by reason in words:
 *  `remote, and codex attaches stdio servers only: web; a name codex cannot use (…): bad.name`. */
export function describeUnattachableMcp(engine, problems) {
  const by = new Map();
  for (const p of Array.isArray(problems) ? problems : []) by.set(p.reason, [...(by.get(p.reason) || []), p.name]);
  return [...by.keys()].sort((a, b) => MCP_REASON_ORDER.indexOf(a) - MCP_REASON_ORDER.indexOf(b))
    .map((r) => `${mcpReasonText(r, engine)}: ${by.get(r).join(', ')}`).join('; ');
}
