# Harness contract — Plan

How the contract in plans/harness-contract-design.md is built: one branch, one pull request, one commit per step.

## Delivery

- One branch, `feat/harness-contract`, cut from the tip of `fix/let-codex-decide-reaches-codex` (the F17 fix, already
  built). One pull request at the end. Never on `dev` directly.
- Each step below ends in one commit, so the single pull request can be read step by step. No push, review or release
  happens between steps. Push and the pull request need an explicit go and an issue number.
- Rebase on `dev` after steps 5 and 9 and before the pull request. The seven in-flight Spec branches touch only
  `src/core/ask/turn.mjs` (6 lines) and `src/core/engines/mock.mjs` (12 lines) in this plan's area.
- Working rule for steps 1 to 8: every commit leaves all command-line snapshots unchanged, proven by a snapshot run
  with no diff. This is what keeps one large change safe.
- Some code exists only to keep the suite green while the work is in progress. It is marked "scaffolding" below and
  step 12 removes it, so none of it is in the pull request's end state.

### What changes for users in this one delivery

1. A run on a CLI that is too old, or that lacks a flag worca sends, is refused before it starts, with the fix named.
   Today it starts and the CLI answers "unknown option".
2. A harness that drops a requested setting says so in the run log.
3. A Codex model on its own endpoint no longer has its key in the agent's environment.
4. Models on a key or endpoint provider can run on Copilot, OpenCode, Goose, Qwen Code, Codex and Gemini CLI. Each
   reach stays switched off until its live run passes.
5. The harness for helper jobs is a setting. Its default keeps today's behaviour.
6. Gemini CLI gets a second driver (ACP), off by default, switched on per harness in settings.
7. Mock runs show each harness's real gaps, not Claude Code's.
8. Fixes: "Let Codex decide" reaches Codex (F17). The session host's cold-restart marker works (F20).

## Build order

Order as built: 0a, 0b, 1, 2, 3, 4, 5a, 5b, then 6 before 5c–5f. Legacy callers keep working through runClaude while
the adapters move onto the request, and the branches 5c–5f remove (a helper job's `onClaude` spreads, the chat turn's
harness branches) can only go once the adapters read neutral access. Then 7, 8, 10 and 12; 9 and 11 last, because
their live runs need the CLIs installed and signed in and a go for paid runs.

As built, 2026-12-02 (no live run, no push; simulated with fake CLIs, a stand-in provider and an in-process broker):
- Done: 0a, 0b, 1, 2, 3, 4, 5a, 5b, part of 5d (overview, PR description, triage, model test on presets), part of 6
  (adapters read `rules` and `access`), 7, 8, 9 (connect() per harness, broker route, sandbox relay, gateway metering,
  plugin rule, Models choices, docs/harness-contract.md, tools/harness-endpoint-probe.mjs), 10, 12's helper setting.
- runStep refuses a connection whose gateway front no live run passed (connectionRefusal); every front but Claude
  Code's and OpenCode's is off. The step, chat, Requirements and Design builders set `model.connection` (and the
  step and Design lead set `connection.tag`) through `gatewayConnectionFor`.
- 5c: chat turns build one request (ask/chat-request.mjs chatRequest) and run it through runStep.
- 5d: helper jobs key routing env and file reading on the facts (presets takesRoutingEnv, readsOwnFiles); auxTextCall
  still builds the older options.
- 5e (part): the Requirements helper call runs as a step request through runStep; profiles.launchOptions and
  interviewCallOptions still build the older options per harness.
- 5f (part): each Design process runs as a step request through runStep (its write guard is the request's
  fileLimits.writeOnly by the legacy mapping); the tools/ scripts still call runClaude.
- 11: superviseSession, the ACP client, the Gemini ACP driver behind settings engines.gemini.driver (off), the
  permission decider; plans/harness-acp-result.md says what is simulated and what a live run must check.
- 12 (part): the mock carries its harness's plan and facts; docs/harness-contract.md says how to add a harness.
- Done since (branch feat/harness-contract): every caller builds a step request, every adapter reads one, and
  runClaude, claude-runner.mjs and legacy.mjs are gone (tests keep the old shape through test/helpers); the capability
  flags gave way to facts and plans; this.claude is this.harness and claudeOpts is harnessOpts; the Engines parts of
  docs/models.md come from the facts. The harness-name list stops at 94 comparisons in 29 files, each with its reason:
  facts cannot replace per-harness words, ids that are not harnesses, or one harness's own rule.
- Left: the rest of 5e and 5f, the rest of 6.

### Step 0a. Close the F17 fix

Branch `fix/let-codex-decide-reaches-codex` holds two uncommitted edits (`src/core/claude-runner.mjs`,
`test/codex-ask-adapter.test.mjs`). The wide test run ended with 27 failed and 7 cancelled of 12,725:
22 timeouts under machine load, 12 assertion failures in 8 files that do not test the runner or Codex.

1. On a quiet machine, run these on `dev` and on the fix branch and compare:
   `node tools/test.mjs test/api-workflow-test-project-try.test.mjs test/api-workflow-test-criteria.test.mjs
   test/split-by-feature.test.mjs test/workflow-test-project-key.test.mjs test/design-thumb.test.mjs
   test/api-workflow-test-round2.test.mjs test/api-workflow-test-guard-routes.test.mjs
   test/api-platform-heartbeat.test.mjs`
2. Rerun the 9 timed-out files alone: `orchestrator-shape-requirements`, `exec-env-backend-plugin`,
   `orchestrator-resume-engine`, `graph-script-runner`, `shape-classic-walk-golden`, `folder-apply`, `cli-script`,
   `orchestrator-workspace-folder`, `ask-api-cards`.
3. Same results on both branches means the fix is clear. Commit, then cut `feat/harness-contract` from it.

### Step 0b. Check each CLI before a run

Goal: a run never starts on a CLI that would answer "unknown option". This is the fix for the problem seen today.
It comes before the snapshot net, so the snapshots pin command lines for CLI versions worca supports.

Add:
- `src/core/engines/cli-support.mjs`: `cliSupport({cli, bin, flags, minVersion, label, update, install})`. It reads
  `--version` and `--help` once per binary (cached through `engines/ready-cache.mjs`) and returns `{}`, `{warning}`
  or `{refusal}`. The refusal names the version, the missing flags and the fix, for example: "GitHub Copilot CLI
  1.0.6 has no --session-id, --usage-output-file. Update it to 1.0.92 or newer (copilot update)."
  It generalizes five checks that exist for chats only: `copilotAskSupport` (`copilot.mjs:572-590`),
  `familyAskSupport` (used at `gemini.mjs:411`, `qwen.mjs:334`), `codexAskSupport` (`codex.mjs:776`), Goose
  (`goose.mjs:559-571`), OpenCode (`opencode.mjs:1070-1085`). Reuse `execCli` and `cliRefusal`
  (`src/core/engines/exec-cli.mjs`).
- Per adapter, two constants beside its argument builder: the lowest supported version, taken from the version its
  header says it was checked on (Copilot 1.0.92, Codex 0.146, Gemini CLI 0.63.0), and the list of every flag the
  builder can send. Step 3 moves both into the facts files.
- `tools/harness-cli-check.mjs`: prints, for each installed CLI, its version, the missing flags and the verdict. It
  is how the six harnesses not tested much so far get checked once they are installed.

Change:
- Every run-start check calls `cliSupport`: `copilotPreflight` (`copilot.mjs:533`), `codexPreflight`
  (`codex.mjs:747`), `cursorPreflight` (`cursor.mjs:325`), `geminiPreflight` (`gemini.mjs:326`), `qwenPreflight`
  (`qwen.mjs:282`), `goosePreflight` (`goose.mjs:360`), `opencodePreflight` (`opencode.mjs:718`). No new gate is
  needed: `_engineChecks` (`run-harness.mjs:4326-4347`) already refuses a local run on a preflight refusal, and
  `engineReadiness` (`engines/readiness.mjs:61`) already shows the reason in the pickers and the setup assistant.
  Remote runs use the sandbox's own pinned CLI and skip the check, as today (4338).
- Copilot effort: send only a value the installed CLI lists for `--reasoning-effort`, else drop it with a run-log
  line (`copilot.mjs:332`, `COPILOT_EFFORTS`).
- `WORCA_SKIP_CLI_CHECK=1` turns the check into a warning, in case a CLI hides a flag from its help text.
- The fake CLIs answer `--version` and `--help` with their flags (`test/helpers/fake-*.mjs`), or runs in tests that
  use them would be refused.

Not done here: support for Copilot older than 1.0.92. Older CLIs are refused with the update command.

Tests:
- `test/cli-support.test.mjs`: a fake CLI with an old help text is refused with the right words, a current one
  passes, an unreadable one warns.
- `test/harness-cli-flags.test.mjs`: for each adapter, build arguments over a matrix of inputs, collect every flag,
  and require each to be in the adapter's declared list. The list cannot go stale.

Done when: on this machine a Copilot run is refused before it starts with the update message, and
`node tools/harness-cli-check.mjs` prints that verdict. After `copilot update`, the same run starts.

### Step 1. Snapshot net (tests only)

Goal: pin what every harness CLI receives from every kind of caller. Today only Claude Code steps, the Claude chat
turn and the title are pinned (`test/claude-argv-snapshot.test.mjs`, 44 fixtures).

- Add `test/helpers/spawn-snapshot.mjs`: the record, normalize and compare logic lifted from
  `test/claude-argv-snapshot.test.mjs` (temp paths, `<PROMPT>`, added env keys, staged files).
- Add `test/helpers/fake-claude.mjs` from the inline fakes in that test and `test/spawn-args.test.mjs:97`.
- Reuse the fake CLIs: `test/helpers/fake-codex.mjs`, `fake-copilot.mjs`, `fake-cursor.mjs`,
  `fake-gemini-family.mjs`, `fake-goose.mjs`, `fake-opencode.mjs`. Extend each to also record the config files the
  adapter writes (`.cursor/cli.json`, `.gemini/settings.json`, the Codex rules file, `OPENCODE_CONFIG_CONTENT`).
- New test files, each under 20 s, each with an entry in `test/timings.json` (`npm run test:timings`):
  - `test/harness-snapshot-steps.test.mjs`: the real executor (`runAgentExecution`) on each of the 7 other
    harnesses for: a read-write step with guardrail rules, a fan-out step, a step with an MCP server, a resume.
  - `test/harness-snapshot-chat.test.mjs`: the locked-down chat turn on codex, copilot, gemini, goose, opencode, qwen.
  - `test/harness-snapshot-helpers.test.mjs`: title, overview, PR description, triage, classifier, night review,
    pinpoint, model test, agent generation, on Claude Code and on the helper harnesses.
  - `test/harness-snapshot-requirements.test.mjs`: `helperCall` profiles none, repo, file per harness, and
    `interviewCallOptions` kinds.
  - `test/harness-snapshot-design.test.mjs`: `designSpawnOptions` per harness.
  - `test/harness-snapshot-session.test.mjs`: a session host turn and a shared turn.
- Record two option shapes per case, because they differ (defaults applied, four keys never forwarded,
  `extraSettings` rewritten at `claude-runner.mjs:280`):
  - what the builder hands to the runner: `test/fixtures/option-snapshots/caller/*.json`;
  - what the adapter's `run` receives: `test/fixtures/option-snapshots/adapter/*.json`.
- Command-line fixtures: `test/fixtures/argv-snapshots/<harness>/<case>.json`. Regenerate with
  `UPDATE_ARGV_SNAPSHOTS=1`.

Done when: the new files pass twice with no fixture diff, and `node tools/suite-guard.mjs` passes.

### Step 2. Contract core and shim

Goal: all traffic flows through the contract, with adapters still fed exactly what they get today.

Add:
- `src/core/harness/request.mjs`: `REQUEST_FIELDS`, `makeRequest(input)`, `withRequest(request, patch)`.
- `src/core/harness/access.mjs`: neutral access and `accessFromLegacy(...)`. Legacy has two sources that are set
  together (`helper-call/profiles.mjs:28-40`): `sandbox` + `askLockdown`, and the Claude tool lists. Precedence:
  `askLockdown` gives `locked`, else `sandbox:'read-only'` gives `read`, else the tool lists.
- `src/core/harness/rules.mjs`: neutral rules, `rulesFromClaude(permissionRules)`, `claudeRulesFrom(rules)`.
  Move the parsers `bashPrefix` and `mcpTarget` here from `src/core/engines/codex.mjs` (about lines 100-115).
- `src/core/harness/legacy.mjs` (scaffolding): `LEGACY_OPTION_KEYS` (62 names: the 61 destructured plus `mock`, read
  from `o` at `claude-runner.mjs:58-61`), `requestFromLegacy(opts)`, and two outputs:
  - `legacyFromRequest(request)`: the exact inverse, for injected test runners;
  - `adapterOptions(request)`: what the adapter's `run` gets today (defaults applied; `engine`, `mock`,
    `workspaceWriteTargets`, `mcpjsonProjectDir` not forwarded; `bin` only when the caller gave one, `:299`).
  `requestFromLegacy` reads the MCP config file once and puts the servers on the request. A plan never reads files.
- `src/core/harness/run-step.mjs`: `runStep(request)` takes over the body of `runClaude` in this order:
  1. the `readGuard` and `writeGuard` throws off Claude Code (`claude-runner.mjs:238-244`);
  2. abort check (246);
  3. remote refusal (253);
  4. adapter lookup (255);
  5. the mock path: `recordMockSpawn` (257), the 8 fields, and `execEnv.runInProcess` for a remote mock (267);
  6. the Claude-only `.mcp.json` approval (273-282) behind an optional adapter hook `prepare`. It stays a dynamic
     import (import cycle), never runs on the mock path, and is skipped when `strictMcpConfig` is true;
  7. `adapter.run(adapterOptions(request))`.

Change:
- `src/core/claude-runner.mjs`: `runClaude(o)` becomes `runStep(requestFromLegacy(o))` (scaffolding).
- An unknown option key throws when `WORCA_STRICT_OPTIONS` is set (set it in `tools/test.mjs`), else warns once.
- Commit `plans/harness-contract-design.md` and `plans/harness-contract-plan.md` (repo copies of this plan).

Code that calls an adapter without the runner, handled in step 6: `src/core/engines/chat-selftest.mjs:190-194`
(passes `probe`), `src/core/session-host.mjs:72` (`runMockSession`), `tools/ask-capture-fixtures.mjs:278`,
`tools/requirements-replay.mjs:35`.

Mapping of the 62 legacy keys:

| Request section | Legacy keys |
|---|---|
| routing | `engine`, `bin` |
| task | `prompt`, `systemPrompt`, `systemPromptMode`, `images` |
| workspace | `cwd`, `noGit`, `addDirs`, `writableDirs`, `writeGuard`, `readGuard` |
| access | `allowedTools`, `tools`, `disallowedTools`, `sandbox`, `askLockdown`, `mcpConfigPath`, `mcpServerGrants`, `strictMcpConfig` |
| rules | `permissionRules` |
| model | `model`, `cliDefault`, `effort`, `modelEnv` (until step 7) |
| session | `resumeSessionId`, `noSessionPersistence` |
| limits | `maxTurns`, `maxBudgetUsd` |
| delegation | `agents`, `appendSubagentSystemPrompt` |
| context | `pluginDirs`, `memoryLoadLog` |
| isolation | `envScrub`, `envAllowlist`, `spawnEnv`, `asAgent`, `execEnv`, `tryGuard`, `settingSources`, `pluginsOff`, `runLoadsUserSettings` |
| observe | `onEvent`, `redactValues`, `includePartialMessages`, `forwardSubagentText` |
| control | `signal` |
| billing | `billTo`, `spawnKind`, `runId`, `threadId` |
| extras.claude | `permissionMode`, `extraSettings`, `disableSlashCommands`, `mainThreadGuard`, `mcpjsonProjectDir` |
| extras.claude, gone after step 6 | `rawEvents`, `agentsViaFile` |
| extras.opencode | `serverAliasSeed` |
| test | `mock`, `workspaceWriteTargets`, `argvInlineLimit` |

Tests: `test/harness-request.test.mjs`, `test/harness-access.test.mjs`, `test/harness-rules.test.mjs` (every rule of
every built-in guardrail set parses and renders back identical; unknown shapes land in `other`),
`test/harness-legacy-roundtrip.test.mjs` (`legacyFromRequest(requestFromLegacy(o))` equals every caller snapshot;
`adapterOptions(requestFromLegacy(o))` equals every adapter snapshot).

Done when: step 1 snapshots show no diff, and `test/spawn-args.test.mjs` and `test/claude-argv-snapshot.test.mjs` pass.

### Step 3. Harness facts

Add `src/shared/harness/facts/{claude,codex,copilot,cursor,gemini,goose,opencode,qwen}.mjs` and
`src/shared/harness/index.mjs` (`HARNESS_FACTS`, `factsOf(name)`, `harnessNames`, `defaultHarness()`).

Derive from facts, keeping every export name and value:
- `src/shared/engine-switch.mjs` `ENGINES` and `SESSION_SUBAGENTS_VERIFIED` (:123). It now imports the facts index, so
  its "import-free" header changes. 91 importing files stay untouched. `model-env.mjs` keeps importing only this file.
- `src/core/model-env.mjs`: the seven `*_EFFORTS` constants, `effortsForEngine` (the chain at 89-91),
  `OWN_SIGNIN_NOTE`, `MODEL_ID_HINT`.
- `src/shared/connections.mjs`: `HARNESS_EFFORTS`, `SIGNIN_LABELS`.
- `src/core/engines/cli-specs.mjs`: `ENGINE_CLIS`, and the lowest version and flag list each adapter got in step 0b.
- `src/shared/engine-setup.mjs` (`binVar`), `src/core/repo-readiness/engines.mjs:29-44` (instruction files),
  `src/core/session-host.mjs:49-54` (cost and usage sets, lost-conversation patterns), the key list of
  `src/core/exec-env/policy.mjs:51-75`, `src/core/helper-call/profiles.mjs:16-26` (`keepsCopy`, `deletesSession`,
  `files`), `src/core/role-defaults.mjs:10` (`ROLE_DEFAULT_HARNESSES`), `src/shared/design-names.mjs:20`
  (`DESIGN_ENGINE_NAMES`), the help text that lists harnesses by hand (`src/cli/worca-cc.mjs:390`).
- `src/core/engines/index.mjs`: the registry checks itself against the facts at load.

Two duplicates with different contents are settled here by checking what each CLI takes:
- `CODEX_EFFORTS`: `model-env.mjs:21` has no `xhigh`, `codex.mjs:352` has it.
- `HELPER_ENGINES`: `model-env.mjs:48` is `[claude, codex]` (has helper model slots), `shared/model-jobs.mjs:63` is
  `[claude, codex, copilot]` (runs helper jobs itself). They become the two facts `helperSlots` and `helpers`.

Add the guard: `test/harness-name-guard.test.mjs` with `test/harness-name-offenders.json`, a per-file count of
harness-name comparisons outside `src/core/engines/` and `src/shared/harness/`. The list may only shrink (same
pattern as `test/suite-guard-offenders.json`).

Tests: `test/harness-facts.test.mjs` (facts equal the registry and every derived list). The existing sync tests stay
untouched and green: `engine-switch-pause`, `engine-switch-sessions`, `engines-registry`, `chat-descriptor`,
`engine-models`, `copilot-models`, `engine-setup`, `design-engines`.

Done when: those tests pass unchanged, the step 1 snapshots show no diff, and the app loads in the browser with the
facts files fetched (network tab shows `/src/shared/harness/...` with status 200).

### Step 4. Plan answers

Four commits.

- 4a, plans with no consumer changed.
  - Add `src/core/harness/plan.mjs`: answer kinds, `checkPlan(request, answers)`, `planFor(harness, partial, ctx)`,
    `planLines(...)`, `consentNeeded(answers)`, `refusals(answers)`.
  - Add `plan(request, ctx)` per adapter in `src/core/engines/<name>-plan.mjs`, built on what exists:
    `codexRulePlan` (`codex.mjs:139`), `copilotRulePlan` + `copilotToolPlan` (`copilot.mjs:152`, `190`),
    `cursorRulePlan` (`cursor.mjs:124`), `geminiRulePlan` (`gemini.mjs:184`), `qwenRulePlan` (`qwen.mjs:136`),
    `opencodeRulePlan` (`opencode.mjs:268`), `codexMcpProblems`, `copilotMcpProblems`, `gooseMcpProblems`.
  - The plan encodes real behaviour, including where flags are wrong today:
    - read access is refused unless locked down on cursor, gemini, qwen, goose, opencode (they throw today);
    - copilot holds tool limits for 4 tool families only;
    - codex and opencode use the tool list only to decide fan-out;
    - opencode caps turns but not spend;
    - gemini effort applies to the 2.5 and 3 families only;
    - remote codex attaches no MCP server; remote copilot and cursor keep url servers only.
  - Tests: `test/harness-plan-<name>.test.mjs` per adapter, and `test/harness-plan-gate.test.mjs`: old helpers and
    plans give the same refusals over a matrix of rule sets and harnesses, in the same order. Consent order: set-all,
    project-all, set-unenforced, project-unenforced, set-partial, project-partial (`run-harness.mjs:3924-3947`).
    Hard order: broker (3919), node MCP grant (3948), routed model (3956), registry MCP (4135).
- 4b, the run-start gate reads plans, words unchanged. `src/core/run-harness.mjs`: `_engineGateOn` (~3725),
  `_engineRefusal` (~3914), `_engineUnenforced`, `_enginePartial`, `_engineRuleReach`, `_enginePartialKind`
  (~3967-3990), `_engineEarlyRefusal` (~4101, the two-pass check with and without consent), `_engineMcpGate`,
  `_engineMcpWarnings`, `_engineMcpRefusal` (~4155-4207). The lines that are not about a request field stay in the
  gate with their words: the one static line per missing ability (3734), the cost-limit lines (3736-3743), the
  host-guard line (3762). The broker refusal (3919), the routed-model refusal (3956-3961) and the "runs on default
  model" lines (3765-3775) stay as gate checks until step 7 turns them into answers on `model.connection`.
  `_engineChecks` (4326) keeps calling `adapter.preflight`, with one neutral argument object
  `{bin, usesSignIn, usesDefaultModel, cleanEnv, envAllow}` in place of the per-harness arguments at 4340-4342.
- 4c, the other consumers. `_engineResumeGate` (4014-4030), `_sessionGate` (3849), 4529, 9159,
  `src/core/session-mode.mjs:13-34`, `src/core/design/engines.mjs:96-128`, `src/core/ask/mcp.mjs:84`,
  `src/core/ask/mcp-deps.mjs:28`, `src/core/helper-call/index.mjs:57`. `runStep` enforces hard refusals: the
  `readGuard` and `writeGuard` throws become plan refusals with the same text.
- 4d, the dropped-setting log lines (user change 2). The fields that may produce such a line come from an explicit
  list, because `runOpts` sets Claude-only fields on every harness today (`phases.mjs:947-1029`).

The capability flags stay as scaffolding until step 12. `test/harness-plan-vs-flags.test.mjs` lists the known
disagreements so new ones fail.

Not changed in this delivery: the chat gate (`chatEngineGate` and the chat descriptors, `chat-descriptor.mjs:17-55`,
`ask/turn.mjs:1510-1525`). It already describes each harness per field.

Existing gate tests stay green: `engine-gate`, `engine-gate-harnesses`, `engine-gate-harnesses-preflight`,
`claude-harness-guards`.

### Step 5. Callers build requests

Six commits. After each, what each adapter receives equals the step 1 adapter snapshots.

- 5a, steps.
  - `src/core/phases.mjs:917` `runOpts` becomes `stepRequest(ctx, ...)`.
  - `src/core/graph/executor.mjs:785-826` calls `runStep` and uses `withRequest` for `signal` and `onEvent`.
  - Upstream harness decisions move behind the request: `orchestrator.mjs:3362` (bin), `:3381` (model guard),
    `run-harness.mjs:4370` (`_engineModel`), `:4383` (`_spawnPermissionRules`, rules now keep their origin),
    `:4415` (`cliDefault` becomes `model.id: null`).
- 5b, sessions.
  - The seam changes to `sessionHost.run(request, member)`. Inside, the host still converts to the old shape
    (scaffolding) until step 6 moves its Claude parts into the Claude adapter.
  - `sharedTurnOpts` (`session-dispatch.mjs:102`) is neutral: it works on requests now. Its `shared` marker becomes
    an argument of the transport.
  - `src/core/engines/mock-session.mjs:67, 213` reads requests.
  - F20: `session-host.mjs:525` and `:768` read `opts.coldRedispatch`, which no builder sets. Carry it on the request.
- 5c, chat. `src/core/ask/spawn.mjs`: `buildAskSpawnOptions` (165) and `buildLockedAskOptions` (246) become one
  `chatRequest()`. Claude Code holds read access and sub-agents natively. The others answer `worca` (reads go
  through worca's read_file, grep, glob) and drop sub-agents. `src/core/ask/turn.mjs:1662-1712` loses its three
  harness branches.
- 5d, helper jobs. `src/core/title.mjs:192` `auxTextCall` builds a request preset. Remove the `onClaude` branches
  in `auto/classify.mjs`, `night/analysis.mjs`, `overview-agent.mjs`, `pr-description.mjs`, `pr-comment-triage.mjs`,
  `model-test.mjs`, `pinpoint.mjs`, `agent-gen.mjs`, `prompt-check/grade.mjs`. The classifier inside the chat's MCP
  child process (`ask/workflow-deps.mjs:220-241`) is part of this.
- 5e, Requirements. `src/core/helper-call/profiles.mjs:32` `launchOptions` becomes request presets (`text`, `repo`,
  `file`) used for every harness, Claude Code included. `helper-call/index.mjs`, `requirements/interview.mjs:228`,
  `attachment-job.mjs:48`, `brief-job.mjs:53`, `helper.mjs:254`, `note-check.mjs:20`, `workflow-tests/judge.mjs:45`.
  `readGuard` becomes `fileLimits.readOnly`.
- 5f, Design and scripts. `src/core/design/spawn-options.mjs:52`, `design/build.mjs:377, 2150, 2190`: `writeGuard`
  becomes `fileLimits.writeOnly`. Scripts: `tools/requirements-real-helper.mjs`, `requirements-real-read.mjs`,
  `design-real-write-guard.mjs`, `docker-smoke.mjs`, `smoke-workspace.mjs`.

Test coupling: about 83 test files call `runClaude` and 54 inject a runner that inspects the old option shape. Add
`test/helpers/legacy-runner.mjs` (`asLegacyRunner(fn)` hands the injected runner the old shape) and apply it at
every seam: `_testing.runClaude`, `runClaudeImpl`, `setRunClaude`, `deps.run`,
`createSessionHosts({transport, plainRun})`, `_testing.onDefinitions`, `_testing.onSharedTurn`, `nightRunClaude`,
`titleRunClaude`, `_deps.runClaude`. This helper stays after the delivery as a test-only tool. Old tests keep
passing through it and are rewritten only where they touch changed behaviour.

Rebase on `dev` after this step.

### Step 6. Adapters read the request

Five commits. Each adapter's `run(request, plan, hooks)` reads neutral fields. `hooks` carries what is not a request
field: `usageDir`, `scratchBase`, `platform`, `chatHome`, and `probe` until step 9. Rules arrive structured, access
arrives as access, and the Claude-format parsing inside non-Claude adapters is deleted. Proof for each: step 1
snapshots, no diff.

- 6a Claude Code: `src/core/engines/claude.mjs`, `claude-events.mjs`. The session host's Claude parts move behind
  an adapter function `hostTurn(request)`: `hostSpawnOpts`, `memberDefinition`, `HOST_CONTRACT`
  (`session-dispatch.mjs`), the raw stream handling (`session-demux.mjs`, `session-host.mjs:75`). `rawEvents` and
  `agentsViaFile` leave the request. Also here, because they are Claude adapter parts outside the adapter folder:
  `src/core/workflow-tests/try-spawn.mjs`, `try-carry.mjs`, and the scripts that call `runClaudeAdapter`
  (`tools/ask-capture-fixtures.mjs`, `tools/requirements-replay.mjs`).
- 6b Codex and Copilot: `codex.mjs`, `copilot.mjs`.
- 6c Gemini and Qwen: `gemini-family.mjs`, `gemini.mjs`, `qwen.mjs`.
- 6d Cursor: `cursor.mjs`.
- 6e Goose and OpenCode: `goose.mjs`, `opencode.mjs`.

### Step 7. Connection contract

Three commits. No new reach yet.

- 7a, one home for "which harness can use which connection". `src/shared/connections.mjs` `harnessesOf` reads
  `facts.speaks` and `facts.endpoint.verified`. The hard-coded copies call it: `settings.mjs:2525-2537` and
  `2649-2666`, `plugin-manifest.mjs:506-511` and `571-597`, `plugin-models.mjs:51`, `policy/registry.mjs:449-467`,
  `model-env.mjs:700-706`, `bridge/registry.mjs:110`.
- 7b, `connect()`. Add `src/core/harness/connection.mjs` with `connectionFor(modelId, harness, {tag, projectDir})`.
  - Claude Code `connect()`: the env building moves from `src/core/config.mjs:730-749` into the Claude adapter,
    with the session host's env patch (`session-host.mjs:577-579`). `resolveModelEnv` stays as a thin caller.
  - Codex `connect()`: `codexEndpointSpawn` (`engines/codex-endpoint.mjs:65-81`).
  - Requests carry `model.connection`. `modelEnv` leaves the request.
  - `_sessionGate` compares members by connection, not by resolved env (`run-harness.mjs:3868, 3874`,
    `session-mode.mjs:33`).
  - The chat's MCP child process gets the connection the same way it gets the harness today
    (`ask/workflow-deps.mjs:220-241`).
  - The routed-model refusal and the "runs on default model" lines become answers on `model.connection`.
- 7c, broker. `brokerEngineRefusal(engine)` (`broker-client.mjs:27`) becomes `brokerConnectionRefusal(connection)`
  and turns into the plan answer on `model.connection`. Callers: `run-harness.mjs:3919`, `ask/models.mjs:176`,
  `engines/readiness.mjs:57, 68`, `design/engines.mjs:98`, `helper-call/index.mjs:57`. A sign-in connection on a
  non-Claude harness is still refused.

Tests kept green: `connections`, `model-env-dispatch`, `config-models-global`, `settings-upstream`, `codex-endpoint`,
`claude-runner-broker`, `broker-engines`. New: `test/harness-connection.test.mjs`.

### Step 8. Gateway core

Three commits. Goal: a neutral inner form, with the production Claude Code path provably unchanged.

- 8a, golden recorder on today's code. `test/gateway-golden.test.mjs` drives `handleMessages`
  (`src/core/bridge/upstream.mjs:143`), which already takes an injected `fetch` and a reply writer. Per case it
  stores in `test/fixtures/gateway-golden/`: every `fetch` call (url, headers, body text), the reply (status,
  headers, all writes joined), telemetry calls and log lines.
  - Cases: chat and Responses upstreams, streaming and buffered, a failed response, the schema-drop retry (203,
    250-267), the effort drop (182, 269-278), OpenRouter options and cost (315, 353), Gemini thought signatures
    across two requests (27, 188, 318, 324), and one Anthropic-to-Anthropic case with unknown top-level fields.
  - Make it repeatable: inject an id source for `msg_bridge_` and `toolu_bridge_` ids (`translate/stream.mjs:56-57`),
    reset module state between cases (`_resetSchemaKeywordDrops`, `_resetEffortDrops`, `_resetBridgeWarnings`,
    `_resetBridgeTelemetry`), add a reset for `extraContentStore` (`bridge/gemini.mjs:34`), and leave the 15 s ping
    out of the comparison (337-339).
- 8b, the neutral path beside the old one. Add `src/core/bridge/neutral.mjs`, `fronts/anthropic.mjs`,
  `upstreams/openai-chat.mjs`, `upstreams/openai-responses.mjs`, `upstreams/anthropic.mjs`. Provider tweaks hook onto
  the upstream writers (`openrouter.mjs:44`, `bridge/gemini.mjs:21-43`, `schema-keywords.mjs`). While both paths
  exist, a switch `WORCA_GATEWAY_NEUTRAL` (scaffolding) picks one, and the golden test runs both and requires
  identical bytes.
- 8c, the neutral path becomes the only path. The switch goes. The old converters (`translate/*`) and their
  converter-level tests are rewritten against the neutral modules. The golden fixtures stay as the regression test.

Reused as is: `registry.mjs` (`upstreamSettings` :201, `providerReadiness` :136), `semaphore.mjs`, `telemetry.mjs`,
the Copilot token exchange (`providers/copilot.mjs:318`).

Done when: the 22 `bridge-*.test.mjs` files pass (converter-level ones in their rewritten form) and the golden test
passes.

### Step 9. Gateway reach

Seven commits. Each reach starts with a probe: `tools/harness-endpoint-probe.mjs <harness>` points the CLI at the
stub endpoints from `src/core/engines/chat-selftest.mjs:71-122` and checks one tool-calling turn. A reach is built
switched off (`endpoint.verified` empty) and is switched on in the same delivery only when its live run passes (D5).
The self-test's `probe` hook becomes an endpoint connection when that harness's `connect()` lands.

- 9a, existing Anthropic front, no new translation.
  - Copilot `connect()`: the BYOK env already used remotely at `exec-env/relay-route.mjs:222-223`
    (`COPILOT_OFFLINE`, `COPILOT_PROVIDER_BASE_URL`, `_API_KEY`, `_TYPE`, `_WIRE_API`), type `anthropic`.
  - OpenCode `connect()`: the provider block already built for the self-test at `opencode.mjs:891-895`.
  - Goose `connect()`: the endpoint env already built for the self-test at `goose.mjs:579`.
  - If the probe shows OpenCode or Goose cannot use an Anthropic endpoint, that harness uses the chat front of 9b.
- 9b, OpenAI chat front. Add `src/core/bridge/fronts/openai-chat.mjs`. Qwen `connect()` from `qwen.mjs:348` and
  `:308`.
- 9c, OpenAI Responses front. Add `fronts/openai-responses.mjs`. Codex reaches chat and Anthropic providers.
- 9d, Codex's direct path moves behind the gateway (user change 3). The key leaves the agent's environment.
- 9e, Gemini front. Add `fronts/gemini.mjs` (`generateContent`, `streamGenerateContent`, `countTokens`). Gemini
  `connect()` from `gemini.mjs:433` and `:355`. Risk: Gemini CLI expects thought signatures. The probe decides whether
  non-Gemini models are usable.
- 9f, broker and remote sandbox per connection. Lift the token mint and revoke out of `runViaBroker`
  (`claude.mjs:948-1029`) into `src/core/harness/broker-route.mjs` for any harness on an endpoint connection.
  `exec-env/relay-route.mjs` `engineModelRoute` (287) derives a route from the connection and `connect()`.
  Sandbox templates for gemini, qwen, goose and opencode are out of scope: `facts.sandbox` stays false for them.
- 9g, cost, plugins, UI, docs.
  - Gateway metering emits usage for local runs, reusing `exec-env/relay-usage.mjs:33-74` and `priceRelayUsage`
    (:224), so cost limits count harnesses that report no cost.
  - Plugins: a plugin model names one `engine` and the manifest hard-codes who may take an endpoint
    (`plugin-manifest.mjs:97, 506-511, 571-597`). Keep the manifest format and relax the rule through `harnessesOf`.
    Update the skill `skills/creating-worca-cc-plugins`.
  - Models page: "Runs on" comes from `harnessesOf` (`ui/public/models/add-model-dialog.mjs`, `catalogue-model.mjs`,
    `jobs-model.mjs`).
  - Docs: `docs/models.md`, new `docs/harness-contract.md`.

Tests: a front test per API (`test/gateway-front-<api>.test.mjs`), a `connect()` test per adapter, step-1-style
snapshots for the new env, and a live profile and scenario per harness under `test/live/profiles/` and
`test/live/scenarios/`.

Rebase on `dev` after this step.

### Step 10. Helper jobs

`helperEngineFor` (`src/core/model-env.mjs:52`) becomes `helperHarnessFor(runHarness)`: the run's own harness when
its plan holds the text preset for untrusted input, else the harness named in a new setting `helpers.harness`
(default `claude`). Callers: `orchestrator.mjs:523`, `:651`, `overview-agent.mjs:90`, `pr-description.mjs:143`,
`pr-comment-triage.mjs:95`, `run-harness.mjs:4338`, `:4500`, `workflow-tests/judge.mjs:45`,
`ui/routes/history/pull-requests.mjs:356`, `ui/routes/runs/artifacts.mjs:181`. Settings: `src/core/settings.mjs`,
`settings-cascade.mjs:350`, Models › Jobs.

### Step 11. ACP driver for Gemini CLI

Three commits.

- 11a, plumbing.
  - `src/core/engines/spawn.mjs`: add `superviseSession(o)`, sharing one inner function with `superviseSpawn`
    (254-444). It keeps stdin open and returns `{ write(line), end(), done }`. After `end()` any exit resolves;
    without that every turn would end as a failed exit. It keeps the stdin error handler (305) and refuses a remote
    environment, where stdin is a file (289, 302). Existing callers see no change.
  - `src/core/engines/acp/client.mjs`: a small in-house JSON-RPC client over line-delimited JSON. Reasons: ACP has a
    v1 and a v2 with different update shapes, the repo already hand-writes every CLI's stream reader, and
    dependencies are pinned exactly. The version Gemini CLI reports at `initialize` is pinned and checked.
  - `test/helpers/fake-acp-agent.mjs`, `test/acp-client.test.mjs`, `test/spawn-session.test.mjs`.
- 11b, driver.
  - `src/core/engines/acp/driver.mjs`: start `gemini --acp` without `--approval-mode yolo` (`gemini.mjs:224`),
    `initialize`, `session/new` with the MCP servers (or `session/load` to resume), `session/prompt`, map
    `session/update` to `engines/events.mjs`, answer `session/request_permission`, cancel on abort.
  - `src/core/harness/permission.mjs`: `decide(rules, access, toolCall)` returns allow or deny from the neutral
    rules. Every decision is logged as an event.
  - The driver also does everything `runFamilyProcess` does today (`gemini-family.mjs:298-412`):
    - redact events, result text and errors (308-315, 369, 407-409);
    - session ids: the foreign-session check and the `gemini:` prefix (317-318, 363). Under ACP the id comes from
      `session/new`, so it is emitted after the spawn. Ids are not shared between the two drivers;
    - workspace folders, the worca-home refusal, store project folders (321-327);
    - the environment: scrub, allow list, `GEMINI_` and `GOOGLE_` prefixes, host pid, the outward guard,
      `GEMINI_CLI_TRUST_WORKSPACE` (329, 350-353; `gemini.mjs:369, 392`);
    - the host guard preamble in the prompt (333-334);
    - the scratch folder shared with the agent user and removed at the end (336-344, 411-412);
    - the admin policy file as a second layer, the refusal when a system policy folder exists, and the stop on a
      policy load error (`gemini.mjs:376-382, 371`);
    - `.gemini/settings.json` through `writeProjectFiles` (`gemini.mjs:383-388`), so a file left by the other driver
      is removed;
    - the turn cap by counting tool calls, error classes, a missing binary (355-393);
    - one fresh attempt when the session is gone, only before any output, never when locked down (397-406);
    - the quota note on the session event (`gemini.mjs:399-402`).
  - `src/core/engines/gemini.mjs` gets `drivers: { cli, acp }`. `gemini-plan.mjs`: under ACP a rule is answered
    `worca` for exactly the action kinds Gemini was measured asking about. Read access becomes holdable (deny every
    write and command), which today throws.
  - Tests: `test/acp-driver.test.mjs` (allow, deny, events, resume, cancel, crash), `test/gemini-acp.test.mjs`.
- 11c, setting, live run, result.
  - Setting `engines.gemini.driver` (`cli` default, `acp`) in `src/core/settings.mjs`, shown on the Gemini tile of
    Models › Catalogue.
  - Live run: a step under a rule that denies `git push`, on both drivers.
  - Write `plans/harness-acp-result.md` with this checklist, which also decides later whether another harness gets
    the driver:
    1. it asks before shell, file write, MCP and web actions, each measured;
    2. it honours a deny and does not route around it with another tool;
    3. sign-in works with no person present;
    4. model and effort can be chosen;
    5. MCP servers attach through `session/new`;
    6. resume works;
    7. usage is reported or gateway-metered;
    8. it is stable over 20 runs;
    9. the protocol version is pinned.

### Step 12. Remove scaffolding, rename, document

- Mock: `getEngine(name, {mock: true})` returns a mock that carries the facts and plan of the harness it stands in
  for (`src/core/engines/index.mjs:86`, `mock.mjs`).
- Delete: the capability flags and `CAPABILITY_FALLBACKS` (`capabilities.mjs`), `runClaude` and what is left of
  `claude-runner.mjs` (Claude helpers move into `engines/claude.mjs`), `src/core/harness/legacy.mjs` (it moves to
  `test/helpers/legacy-request.mjs`), `WORCA_STRICT_OPTIONS` warn-once mode (unknown keys always throw).
- Renames: `this.claude` to `this.harness` (157 uses in `run-harness.mjs` and `orchestrator.mjs`), `claudeOpts` to
  `harnessOpts` (26), the runner seams to `runStepImpl`. The Spec branches do not touch these two files.
- `test/harness-name-offenders.json` down to zero or to a short list with a reason per entry.
- Docs: rewrite the Engines parts of `docs/models.md`, fix its first line (F16), finish `docs/harness-contract.md`
  with "how to add a harness".

## Risks

- R1. The production Claude Code path breaks. Mitigation: shim first, and the no-diff snapshot rule on every commit.
- R2. One very large pull request is hard to review, and nothing lands until everything is done. This follows from
  D6. Mitigation: one commit per step so it can be read in order, the snapshot fixtures as proof of no change, and a
  pull request text that lists the eight user-visible changes.
- R3. The branch lives long and drifts from `dev`. Mitigation: the three rebase points.
- R4. About 140 test files depend on the old option shape. Mitigation: `asLegacyRunner`.
- R5. Gate and run-log words and their order are pinned by tests. Mitigation: plan lines reuse today's texts, and
  the gate test pins order.
- R6. Translation loses detail (tool calls, streaming, thinking) across four fronts. Mitigation: golden tests, the
  probe, a live run, and each reach off until verified.
- R7. CLI facts taken from web docs are wrong or change by version. Mitigation: probe first for every reach, and
  record the lowest verified version in the facts.
- R8. ACP changes shape. Mitigation: pinned version, in-house client, driver off by default.
- R9. The full suite takes about 50 minutes and times out when two suites run at once. Mitigation: one suite at a
  time, `npm run test:related` per step, one full `npm test` at the end.

## Verification

After every step:
1. `UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/claude-argv-snapshot.test.mjs
   test/harness-snapshot-*.test.mjs`, then `git status --short test/fixtures` must be empty (steps 1 to 8).
2. `node tools/test.mjs <the files named in the step>`, then `npm run test:related`.
3. `node tools/suite-guard.mjs` when test files were added.

Once, before the pull request, on a quiet machine:
0. `node tools/harness-cli-check.mjs`: every installed CLI is either supported or refused with a named fix.
1. Full `npm test`.
2. Load the app in the browser: the facts files are fetched, the Models page shows "Runs on" per model.
3. One mock run and one live Claude Code run through the UI (`test/live/run.mjs` with the claude profile).
4. A live run per reached harness on a bridged model, with one tool call and the cost shown on the run page:
   Copilot, OpenCode, Goose, Qwen Code, Codex, Gemini CLI.
5. The Gemini ACP live run with the deny rule, on both drivers.
6. A harness whose live run cannot be done stays switched off in the facts, and the pull request text says so.

## Not verified

- The web-doc facts about each CLI's endpoint settings and ACP behaviour, including whether Gemini asks for
  permission when it is not in yolo mode. Each is checked by the probe or the live run in its own step.
- Whether the 12 assertion failures in step 0a also fail on clean `dev`.
- Whether the wrong-command failures on other machines have the same cause as here (a Copilot CLI older than the
  adapter expects). The user could not share details. The step 0b check also catches a newer CLI that removed a
  flag. It does not catch a CLI that keeps a flag but changes what it does.
- The flag check was run for Copilot only. Codex, Cursor, Gemini CLI, Qwen Code and Goose are not installed here.
- Whether the agent-user sudo setup relays a long-lived stdin pipe (matters for step 11a).
- Whether the neutral path can keep the upstream body's JSON key order (matters for the step 8 byte comparison).
- Whether any helper caller passes option keys outside the 62. The strict-keys check in step 2 will show it.
- Line numbers in files the review did not open: `settings.mjs`, `policy/registry.mjs`, `exec-env/relay-route.mjs`,
  `config.mjs:730-749`, `codex-endpoint.mjs`.
