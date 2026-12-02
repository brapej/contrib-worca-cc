# Harness contract — Design

The target design of the harness-neutral contract: what a step request holds, the facts each harness
declares, the plan answer each adapter gives, and how a model reaches a harness. The build order is
plans/harness-contract-plan.md.

## Context

Worca runs agents on eight harnesses: Claude Code, Codex, Copilot, Cursor, Gemini CLI, Qwen Code, Goose, OpenCode.
The process layer (`src/core/engines/spawn.mjs`, `events.mjs`) is already harness-neutral. The contract is not:

- Every caller goes through `runClaude(opts)` in `src/core/claude-runner.mjs`: 62 options, 29 used by Claude Code only.
  An option missing from its hand-kept list is dropped without a word (F17 `cliDefault`, F20 `coldRedispatch`).
- The 13 capability flags (`src/core/engines/capabilities.mjs`) only say what a harness lacks compared to Claude Code,
  and they disagree with what the adapters really do in at least 8 places.
- Tool names and guardrail rules are in Claude Code's format. Six adapters each parse them back.
- "What may the agent do" is said in two dialects: tool lists for Claude Code, `sandbox` + `askLockdown` for the rest.
- Providers reach Claude Code only: worca's bridge serves the Anthropic API alone. Codex has a second, separate path.
- Harness names are compared in about 390 places across 103 files outside the adapter folder.

Intended outcome: the Claude Code adapter has no private options. Adding a harness means one facts file and one adapter.
A model on a key or endpoint provider runs on every harness whose CLI accepts an endpoint.

### The problem seen today: wrong or unknown commands

The user reports that harnesses, mostly Copilot, are invoked with wrong or unknown commands. Checked on this machine:

- The Copilot adapter was written for Copilot CLI 1.0.92 and 1.0.100 (`src/core/engines/copilot.mjs:7-10`).
  The installed CLI is 1.0.6.
- Copilot 1.0.6 answers `error: unknown option` to `--session-id=<uuid>` and to `--usage-output-file`. Worca sends
  both on a fresh run (`copilot.mjs:323-340`). It also rejects the effort values `none`, `minimal` and `max`.
- Before a run, worca only checks that the binary starts (`copilotPreflight`, `copilot.mjs:533-557`). A version and
  flag check exists for chats only (`copilotAskSupport`, `copilot.mjs:572-590`, lowest version 1.0.100).
- The same gap exists for every harness: lowest-version constants exist for chats only (`*_ASK_MIN_VERSION`).

So the cause is not the shape of the contract. Each adapter is written for one CLI version, and nothing checks the
installed CLI before a run. The contract change alone would not fix this. Step 0b below does.

### Decisions taken with the user

- D1. The contract belongs to worca. ACP is one driver behind it, not the contract.
- D2. The plan covers the whole solution in full detail.
- D3. ACP is built as a working second driver for one harness, Gemini CLI.
- D4. Providers: full gateway, so any harness whose CLI accepts an endpoint reaches any provider.
- D5. Every new reach and the ACP driver are checked with a live run on the real CLI. The user installs and signs in
  to Codex, Gemini CLI, Qwen Code and Goose before the final check. Installed today: claude 2.1.319, copilot 1.0.6,
  opencode 1.19.5.
- D6. All in one: one branch, one pull request, no phased rollout. The work below has an order, because code has to
  be written in some order, but nothing is pushed, reviewed or released between the steps.
- D7. The fix for wrong or unknown commands (a version and flag check before every run) goes inside the same pull
  request, as its first step. The failures stay until the whole change lands. Until then, `copilot update` on the
  affected machines removes the Copilot failures found here.

### Limits that no plan removes

- L1. Cursor has no setting that points it at a model endpoint (`cursor.mjs:517`). It stays sign-in only.
- L2. A subscription sign-in works only in its own harness. The gateway covers key and endpoint providers.
- L3. A CLI that cannot enforce a rule still cannot. The contract makes that visible. Worca-side approval (ACP) is the
  only harness-independent answer, and only for the actions a CLI asks about.
- L4. Claude Code will still hold the most fields. Neutral means one contract, not equal results.

### How this plan was checked

Three code maps (callers, adapters, provider layer) and one review of this plan against the code. The review's
corrections are folded in. Open items are listed under "Not verified" at the end.

## Target design

New contract code lives in `src/core/harness/`. Browser-safe data lives in `src/shared/harness/`. The browser and
`model-env.mjs` may not import an adapter. Shared files are served as plain modules (`ui/server.mjs:2301`), nested
folders included, and `src/` ships whole in the package. Adapters stay in `src/core/engines/`, no mass file moves.

### C1. Step request

```js
runStep({
  harness: 'codex', bin: '/path' /* only when the caller gave one */,
  task:      { instructions, instructionsMode: 'append'|'replace', prompt, attachments: [{kind:'image', path}] },
  workspace: { cwd, git: true, dirs: [{ path, write: true }],
               fileLimits: { readOnly: [path], writeOnly: [dir] } },
  access:    { level: 'locked'|'read'|'write',        // locked = worca's own tools only
               shell: bool, search: bool, web: bool, subagents: bool, skills: bool,
               mcp: { servers: [{ name, def, required: bool }], grants: [{ server, tool }], only: bool } },
  rules:     [{ deny: 'command', prefix: ['git','push'], origin: 'set'|'project'|'floor', text: 'Bash(git push:*)' },
              { deny: 'path', op: 'read'|'write', glob, origin, text }, { deny: 'mcp', server, tool, origin, text },
              { deny: 'web', origin, text }, { deny: 'other', origin, text }],
  model:     { id: 'gpt-5.5' | null /* harness decides */, effort: 'high', connection },
  session:   { resume: token, persist: true },
  limits:    { turns, spendUsd },
  delegation:{ agents: {name: def}, sharedInstructions },
  context:   { skills: [dir], memoryLoads: logPath },
  isolation: { cleanEnv, envAllow: [], env: {}, runAs: 'agent'|null, where: execEnv|null, outwardGuard,
               userConfig: 'none'|'project'|'all'|'signInOnly' },
  observe:   { onEvent, redact: [], partialText: bool, subagentText: bool },
  control:   { signal },
  billing:   { payer, kind, runId, threadId },
  extras:    { claude: { permissionMode, toolLists: {allowed, offered, withheld}, extraSettings,
                         disableSlashCommands, mainThreadGuard, mcpjsonProjectDir },
               opencode: { serverAliasSeed } },
  test:      { mock, mockWriteTargets, argvInlineLimit },
})
```

Notes:
- `access.level` plus the switches is what every adapter and plan reads. The exact Claude tool lists, when a caller
  needs finer control (agent frontmatter), ride in `extras.claude.toolLists`. Single MCP tool grants are neutral.
- `permissionMode` is a Claude Code concept exposed by `--permission-mode` (`src/cli/worca-cc.mjs:397`), so it is an
  extra.
- A rule keeps where it came from and its original text. The gate words differ by origin, and the floor is never judged.
- Every field is listed in `REQUEST_FIELDS` with its type and what happens when a harness cannot hold it: `refuse`,
  `needsConsent` (today's "Allow unguarded") or `drop`. An unknown key throws. `extras.<another harness>` is ignored.
- Requests are frozen shallowly (`signal`, `onEvent` and `execEnv` are live objects). `withRequest(request, patch)`
  makes a changed copy.

### C2. Harness facts

One import-free file per harness, `src/shared/harness/facts/<name>.mjs`:

```js
export default Object.freeze({
  name: 'codex', label: 'OpenAI Codex', beta: true,
  cli: { bin: 'codex', envVar: 'WORCA_CODEX_BIN', label: 'Codex CLI', windows: [/* exe candidates */], allowNode: true,
         minVersion: '0.146', verifiedOn: ['0.146','0.154'], flags: [/* every flag the adapter can send */],
         update: 'npm i -g @openai/codex' },
  efforts: ['minimal','low','medium','high'], modelId: null,
  signIn: { own: false, label: 'ChatGPT sign-in', note: '' },
  models: true, helpers: true, helperSlots: true, subagents: true, rules: 'partly' /* 'all' | 'partly' | 'none' */,
  cost: 'priced' /* 'reported' | 'priced' | 'none' */,
  chat: { images: true, pdfs: false, verified: true }, sandbox: true,
  session: { prefix: 'codex:', lostConversation: [/* patterns */] },
  instructionFiles: ['AGENTS.override.md','AGENTS.md'], skillsDir: '.agents/skills',
  helperCalls: { keepsCopy: false, deletesSession: false, files: false },
  speaks: ['openai-responses'], endpoint: { verified: ['openai-responses'] }, drivers: ['cli'],
});
```

### C3. Plan answer

`adapter.plan(request, ctx)` answers every field the request sets:

```js
[{ field: 'rules[0]', answer: 'partly', how: 'as a command rule; a redirect or variable slips past' },
 { field: 'limits.spendUsd', answer: 'worca', how: 'the gateway meters spend' },
 { field: 'access.level', answer: 'refused', why: 'no read-only mode unless locked down' }]
```

Answers: `held`, `partly`, `worca` (worca enforces or provides it), `dropped`, `refused`. A set field with no answer
is refused. `ctx` carries what changes the answer: remote or local, driver, home, platform, `projectDir`, consent
given, broker on, host guard on. `planFor(harness, partialRequest, ctx)` answers a profile that holds only rules and
MCP servers, for the run-start gate, which runs before any step exists. `adapter.preflight` stays a separate check.

### C4. Connection and gateway

A model is reached over `{kind:'signin', harness}` or
`{kind:'endpoint', provider, api, baseUrl, credential, headers, model}`. Each adapter exports `connect(endpoint)`,
which returns the env, arguments and files that point its CLI at an endpoint. Worca's gateway (today's bridge) serves
the API the harness speaks and translates to the provider's API through one neutral inner form:

```js
// request
{ model, system: [{text}], messages: [{ role, parts: [ {type:'text',text} | {type:'image',mediaType,data}
  | {type:'thinking',text,signature} | {type:'toolCall',id,name,input} | {type:'toolResult',id,content,isError} ] }],
  tools: [{name,description,schema}], toolChoice, maxOutputTokens, temperature, effort, stream }
// every part may carry `provider: {...}`, passed through untouched (Gemini thought signatures, Responses markers)
// stream events
start | text | thinking | toolCallStart | toolCallInput | toolCallEnd | usage | stop | error
```

Fronts (what a CLI speaks): Anthropic Messages (exists), OpenAI chat completions, OpenAI Responses, Gemini
generateContent. Upstreams (what a provider speaks): anthropic, openai-chat, openai-responses. Same API on both
sides passes straight through, as the Anthropic case does today.

