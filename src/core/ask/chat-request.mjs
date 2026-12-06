// src/core/ask/chat-request.mjs — a chat turn's step request (the harness contract, step 5c). Its own module, apart from
// spawn.mjs: the request builder reads the MCP config and the harness facts, which the chat's MCP child (which imports
// spawn.mjs) does not need.
import { askRequestParts } from './spawn.mjs';
import { chatDescriptor } from '../engines/chat.mjs';
import { makeRequest } from '../harness/request.mjs';
import { mcpServersOf } from '../harness/access.mjs';
import { gatewayConnectionFor } from '../harness/connection.mjs';
import { factsOf, defaultHarness } from '../../shared/harness/index.mjs';

/**
 * A chat turn's step request (the harness contract, step 5c), one builder for every harness. A harness with a chat
 * descriptor (engines/chat.mjs) runs the chat locked down (spawn.mjs askRequestParts): worca's read_file, grep and glob
 * in place of its own file tools, no sub-agents, and its memory named in the instructions (`memoryLine`), since no
 * folder of memory is added to it. The default harness holds read access and sub-agents itself. Routing env
 * (`resolveModelEnv(model)`) only for a harness checked on Anthropic Messages (its facts' endpoint.verified). The MCP
 * config's servers ride the access. A relayed chat runs as the person's agent user.
 * @param {object} o  askRequestParts's options; `turn` without `modelEnv`
 * @param {string} [o.engine]  the chat's harness (the default harness when absent)
 * @param {boolean} [o.relayed]
 * @param {(model:string)=>object} [o.resolveModelEnv]
 * @param {string} [o.memoryLine]  the locked-down chat's memory line (prompt.mjs codexMemoryLine)
 * @returns {object} a step request (harness/request.mjs)
 */
export function chatRequest({ engine, turn = {}, relayed = false, resolveModelEnv = null, memoryLine = '', ...o } = {}) {
  const harness = engine || defaultHarness();
  const locked = !!chatDescriptor(harness);
  const routed = (factsOf(harness)?.endpoint?.verified || []).includes('anthropic-messages');
  const parts = askRequestParts({
    ...o, relayed, engine: harness,
    turn: { ...turn, systemPrompt: locked ? String(turn.systemPrompt ?? '') + memoryLine : turn.systemPrompt,
      modelEnv: routed && typeof resolveModelEnv === 'function' ? resolveModelEnv(turn.model) : undefined },
  });
  const servers = mcpServersOf(parts.access?.mcp?.configPath);
  // A harness other than Claude Code on a gateway model carries its connection (harness/connection.mjs).
  const connection = gatewayConnectionFor(turn.model, harness);
  return makeRequest({
    ...parts,
    ...(connection ? { model: { ...parts.model, connection } } : {}),
    access: servers === undefined ? parts.access : { ...parts.access, mcp: { ...parts.access.mcp, servers } },
    isolation: relayed ? { ...parts.isolation, runAs: 'agent' } : parts.isolation,
  });
}
