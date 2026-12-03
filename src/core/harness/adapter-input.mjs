// src/core/harness/adapter-input.mjs — the request fields every adapter reads, under the names of its own input (the
// harness contract, T2). Each adapter's input function (engines/<name>.mjs) starts from these and adds its own; runStep
// hands that input to the adapter's process function. Defaults are the runner's: this process's cwd, empty
// instructions and prompt, a no-op listener. A key whose value is undefined stays: the adapter reads it as absent.
const noop = () => {};

/**
 * The 17 fields every adapter reads, in the order its input lists them.
 * @param {Readonly<object>} request  harness/request.mjs
 */
export function commonInput(request) {
  const t = request.task || {}; const i = request.isolation || {}; const ob = request.observe || {};
  return {
    cwd: request.workspace?.cwd ?? process.cwd(),
    systemPrompt: t.instructions ?? '',
    prompt: t.prompt ?? '',
    model: request.model?.id,
    onEvent: ob.onEvent ?? noop,
    signal: request.control?.signal,
    // Only a caller's own binary: each harness has its own default, which the adapter knows.
    bin: request.bin || undefined,
    resumeSessionId: request.session?.resume,
    access: request.access,
    envScrub: i.cleanEnv,
    envAllowlist: i.envAllow,
    asAgent: i.runAs === 'agent' ? true : i.runAs,
    mcpConfigPath: request.access?.mcp?.configPath,
    spawnEnv: i.env,
    redactValues: ob.redact,
    maxTurns: request.limits?.turns,
    tryGuard: i.outwardGuard,
  };
}

/** `workspace.git` as the adapters' `noGit`: false unless the request says the folder is no git checkout. */
export const noGitOf = (request) => request.workspace?.git === undefined ? false : !request.workspace.git;
