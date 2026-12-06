// src/core/engines/gateway-connect.mjs — connect() of the harnesses that reach a key or endpoint provider through worca's
// gateway (the harness contract C4, step 9): each points its CLI at the gateway front it speaks for the model's catalog
// entry, with the gateway's own secret as its key; the provider's key never leaves worca.
//   Copilot   BYOK offline mode at the Anthropic front (COPILOT_PROVIDER_*; as the sandbox relay already does)
//   OpenCode  an OpenAI-compatible provider block at the chat front (the chat self-test's `probe.url`)
//   Goose     its OpenAI provider at the chat front (OPENAI_HOST / OPENAI_BASE_PATH; the self-test's env)
//   Qwen Code its OpenAI auth at the chat front (OPENAI_BASE_URL; the self-test's env)
//   Gemini    GOOGLE_GEMINI_BASE_URL at the Gemini front (the self-test's env)
//   Codex     a custom Responses provider at the Responses front, as the sandbox relay points it (codexRelayArgs)
// A harness takes a gateway connection only once its facts' `endpoint.gateway` lists the front (harness/connection.mjs
// connectionRefusal); until then nothing asks these. On today: OpenCode. The gateway is loaded on the first call.
import { factsOf } from '../../shared/harness/index.mjs';

/** The front each harness speaks at the gateway, and the path under the entry's base URL. */
export const GATEWAY_FRONT_OF = Object.freeze({
  copilot: 'anthropic-messages', opencode: 'openai-chat', goose: 'openai-chat', qwen: 'openai-chat', gemini: 'gemini', codex: 'openai-responses',
});

async function gatewayFor(connection, tag) {
  const { bridgeBaseUrl, bridgeSecret } = await import('../bridge/server.mjs');
  return { base: bridgeBaseUrl(connection.model, { tag: tag || undefined }), secret: bridgeSecret() };
}

/**
 * What points `harness`'s CLI at the gateway for `connection`: `{ env?, args?, probe?, model?, secrets }`, or `{}` for a
 * connection that is not through the gateway. `probe` is the adapter's own endpoint hook (its chat self-test's);
 * `model` the id the CLI is handed in place of the catalog id.
 */
export async function gatewayConnect(harness, connection, { tag } = {}) {
  if (connection?.kind !== 'endpoint' || connection.via !== 'gateway') return {};
  const { base, secret } = await gatewayFor(connection, tag);
  const secrets = [secret];
  switch (harness) {
    case 'copilot':
      return { env: { COPILOT_OFFLINE: 'true', COPILOT_PROVIDER_BASE_URL: base, COPILOT_PROVIDER_API_KEY: secret, COPILOT_PROVIDER_TYPE: 'anthropic' }, model: connection.model, secrets };
    case 'opencode':
      return { probe: { url: base, apiKey: secret, name: connection.model }, model: `worca/${connection.model}`, secrets };
    case 'goose': {
      // Goose joins its host and base path: the entry's path rides the base path, so the host keeps none to lose.
      const u = new URL(base);
      return { probe: { env: { OPENAI_HOST: u.origin, OPENAI_BASE_PATH: `${u.pathname.replace(/^\/+/, '')}/v1/chat/completions`, OPENAI_API_KEY: secret } },
        model: `openai/${connection.model}`, secrets };
    }
    case 'qwen':
      return { probe: { env: { OPENAI_API_KEY: secret, OPENAI_BASE_URL: `${base}/v1`, OPENAI_MODEL: connection.model } }, model: connection.model, secrets };
    case 'gemini':
      return { probe: { env: { GEMINI_API_KEY: secret, GOOGLE_GEMINI_BASE_URL: base, GOOGLE_GENAI_USE_VERTEXAI: 'false', GOOGLE_GENAI_USE_GCA: 'false' } }, model: connection.model, secrets };
    case 'codex': {
      const { codexRelayArgs, CODEX_RELAY_KEY_ENV } = await import('../exec-env/relay-route.mjs');
      // `baseUrl` and `apiKey`: what a sandbox's model relay calls in its place (exec-env/relay-route.mjs codexRoute).
      return { args: codexRelayArgs(`${base}/v1`), env: { [CODEX_RELAY_KEY_ENV]: secret }, model: connection.model, baseUrl: `${base}/v1`, apiKey: secret, headers: {}, secrets };
    }
    default: return {};
  }
}

/** Whether `harness`'s facts switch its gateway front on (a live run checked it). */
export const gatewayOn = (harness) => (factsOf(harness)?.endpoint?.gateway || []).includes(GATEWAY_FRONT_OF[harness]);

/** connect() for one harness: its gateway connection; Codex keeps its direct endpoint (codex-connect.mjs) otherwise. */
export const gatewayConnectFor = (harness) => (connection, o) => gatewayConnect(harness, connection, o);
