// src/core/engines/codex-connect.mjs — the Codex adapter's connect() (the harness contract C4, harness/connection.mjs):
// a model on its own OpenAI Responses endpoint (a direct connection) gets Codex's model_provider overrides and the key
// in its env (codex-endpoint.mjs codexEndpointSpawn); a sign-in gets nothing (codex login). Throws (auth class) when the
// endpoint has no usable key.
import { codexEndpointSpawn } from './codex-endpoint.mjs';

/** @returns {Promise<{args?:string[], env?:Record<string,string>, secrets?:string[]}>} */
export async function codexConnect(connection) {
  if (connection?.kind !== 'endpoint' || connection.via !== 'direct') return {};
  const spawn = codexEndpointSpawn(connection.model);
  return spawn ? { args: spawn.args, env: spawn.env, secrets: spawn.secrets } : {};
}
