// src/shared/providers.mjs — model provider ids that more than one place compares. Import-free: served to the browser as-is.

/** The GitHub Copilot model provider: a sign-in, not a key (`providers.copilot`, a model's `upstream.provider`, a broker
 *  slot's `auth`). Not the Copilot harness, which is a harness name and answers through its facts (src/shared/harness). */
export const COPILOT_PROVIDER = 'copilot';
