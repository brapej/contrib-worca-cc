// src/core/engines/codex-connect.mjs — the Codex adapter's connect() (the harness contract C4, harness/connection.mjs):
// a model on its own OpenAI Responses endpoint (a direct connection) gets Codex's model_provider overrides and the key
// in its env (codex-endpoint.mjs codexEndpointSpawn); a sign-in gets nothing (codex login). Throws (auth class) when the
// endpoint has no usable key.
import { codexEndpointSpawn } from './codex-endpoint.mjs';
import { gatewayConnect } from './gateway-connect.mjs';

/** A gateway connection rides the gateway's Responses front (gateway-connect.mjs).
 *  @returns {Promise<{args?:string[], env?:Record<string,string>, model?:string, secrets?:string[]}>} */
export async function codexConnect(connection, o = {}) {
  if (connection?.kind === 'endpoint' && connection.via === 'gateway') return gatewayConnect('codex', connection, o);
  if (connection?.kind !== 'endpoint' || connection.via !== 'direct') return {};
  const spawn = codexEndpointSpawn(connection.model);
  // All of codexEndpointSpawn's endpoint: a sandbox's model relay calls its baseUrl with its key and headers in its place.
  return spawn ? { ...spawn } : {};
}
