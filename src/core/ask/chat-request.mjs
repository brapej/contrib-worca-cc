// src/core/ask/chat-request.mjs — a chat turn's step request (the harness contract, step 5c). Its own module, apart from
// spawn.mjs: the request builders load the harness layer, which the chat's MCP child (which imports spawn.mjs) must not.
import { buildAskSpawnOptions } from './spawn.mjs';
import { chatDescriptor } from '../engines/chat.mjs';
import { requestFromLegacy } from '../harness/legacy.mjs';
import { factsOf, defaultHarness } from '../../shared/harness/index.mjs';

/**
 * A chat turn's step request (the harness contract, step 5c), one builder for every harness. A harness with a chat
 * descriptor (engines/chat.mjs) runs the chat locked down (buildLockedAskOptions): worca's read_file, grep and glob in
 * place of its own file tools, no sub-agents, and its memory named in the instructions (`memoryLine`), since no folder
 * of memory is added to it. The default harness holds read access and sub-agents itself (buildAskSpawnOptions).
 * Routing env (`resolveModelEnv(model)`) only for a harness checked on Anthropic Messages (its facts' endpoint.verified).
 * A relayed chat runs as the person's agent user.
 * @param {object} o  buildAskSpawnOptions's options; `turn` without `modelEnv`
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
  const options = buildAskSpawnOptions({
    ...o, relayed, engine: harness,
    turn: { ...turn, systemPrompt: locked ? String(turn.systemPrompt ?? '') + memoryLine : turn.systemPrompt,
      modelEnv: routed && typeof resolveModelEnv === 'function' ? resolveModelEnv(turn.model) : undefined },
  });
  return requestFromLegacy({ ...options, ...(relayed ? { asAgent: true } : {}) });
}
