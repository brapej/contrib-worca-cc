// src/core/engines/claude-connect.mjs — the Claude adapter's connect() (the harness contract C4, harness/connection.mjs):
// what points Claude Code at a connection. Every kind rides Claude Code's env: a model through worca's gateway gets the
// gateway's address and its token (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN), a routed model its own endpoint env, a
// catalog entry its other knobs, a plain id nothing (resolveModelEnv, config.mjs). Rejects (auth class) when the
// gateway's provider is not ready, before anything spawns. config.mjs is loaded on the first call: the adapter registry
// may not pull it in at load (its catalog reads lead back to the runner).

/** @returns {Promise<{env?:Record<string,string>}>} */
export async function claudeConnect(connection, { tag } = {}) {
  const { resolveModelEnv } = await import('../config.mjs');
  const env = resolveModelEnv(connection?.model || undefined, { tag: tag || undefined });
  return env ? { env } : {};
}
