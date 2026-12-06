# The harness contract

Worca runs its agents on eight **harnesses**: the Claude Code, Codex, GitHub Copilot, Cursor, Gemini CLI, Goose,
OpenCode and Qwen Code command-line tools. This page explains how Worca talks to all of them in one way, and what to
do when you want a harness to reach a model it does not reach today. It is for people who change Worca or check a
harness before turning something on. For picking models, see [models.md](models.md).

## The step request

Every agent spawn starts as one **step request** (`src/core/harness/request.mjs`). It says what the agent should do
and under which limits, in Worca's own words, not in any harness's flags:

| Part | What it holds |
|---|---|
| `task` | the instructions, the prompt, attached images |
| `workspace` | the working folder, extra folders, which files the agent may read or write |
| `access` | what the agent may do: locked (a chat), read, or write; which tools and MCP servers |
| `rules` | Worca's guardrail deny rules, as commands, paths, web and MCP rules |
| `model` | the model, its effort, and its **connection** (see below) |
| `session` | the session to resume |
| `limits` | the turn cap and the spend cap |
| `isolation` | a clean environment, the agent user, a sandbox |
| `billing` | who pays, and the run or chat it belongs to |

`runStep` (`src/core/harness/run-step.mjs`) takes a request, checks it against the harness's **plan**, connects the
model, and lets each adapter read the request into its own input.

## Plans: how far a harness holds a request

Each harness has a plan (`src/core/engines/<harness>-plan.mjs`). For every field of a request it answers one of:

- **held**: the harness does it.
- **partly**: it does part of it; the run log says which part.
- **worca**: Worca does it around the harness.
- **dropped**: the harness ignores it; the run log says so.
- **refused**: the harness cannot do it safely, so the run does not start.

For example, Gemini CLI, Qwen Code, Goose, OpenCode and Cursor refuse a read-only step: they have no read-only mode,
so Worca does not pretend they do.

## Facts: one place per harness

What Worca knows about each harness lives in `src/shared/harness/facts/<harness>.mjs`: its label, its command-line
tool and the lowest version Worca checked, the flags Worca sends, its efforts, how it signs in, its sandbox, and the
model APIs it was checked on (`endpoint`). The rest of Worca reads these facts instead of naming harnesses in code.

Before each run Worca reads the installed tool's `--version` and `--help`. A tool older than the facts say, or one
whose help lacks a flag Worca sends, is refused with the fix (for example: *update it with `copilot update`*).
`node tools/harness-cli-check.mjs` prints the same check for every installed tool.

## Connections: how a model is reached

A model's **connection** (`src/core/harness/connection.mjs`) is one of:

- **sign-in**: the harness's own login (a Claude, ChatGPT, Copilot or Cursor account, Gemini or Qwen sign-in). It
  stays with that harness.
- **endpoint through the gateway**: a model on a key or endpoint provider (OpenAI-compatible, Anthropic-compatible,
  OpenRouter, GitHub Copilot's API). The harness calls Worca's **gateway** on this machine, and the gateway calls the
  provider. The provider's key never reaches the agent.
- **endpoint, direct**: Codex calling an OpenAI Responses endpoint itself.
- **routing env**: Claude Code's `ANTHROPIC_BASE_URL` routing.

Each adapter has a `connect()` that turns a connection into what its tool needs: an address, a key, and the model
name (`src/core/engines/gateway-connect.mjs`, `claude-connect.mjs`, `codex-connect.mjs`).

## The gateway

The gateway is Worca's model bridge (`src/core/bridge`). It answers each harness in the API that harness speaks,
called a **front**:

| Front | Path under `/m/<model>` | Harness |
|---|---|---|
| Anthropic Messages | `/v1/messages` | Claude Code, Copilot (BYOK mode) |
| OpenAI chat completions | `/v1/chat/completions` | OpenCode, Goose, Qwen Code |
| OpenAI Responses | `/v1/responses` | Codex |
| Gemini | `/v1beta/models/<m>:generateContent` | Gemini CLI |

Every front turns its request into one neutral form (`bridge/neutral.mjs`), and the same core calls the provider.
`test/gateway-golden.test.mjs` pins the core's exact bytes.

**Today Claude Code and OpenCode reach the gateway.** A front counts for a harness only once its facts list it under
`endpoint.gateway`, and a front goes there only after a live run with the real tool passed. Until then the connection
is refused before the run starts, and the Models page does not list the model under that harness. OpenCode's chat
completions front is on: a pipeline step, a chat turn, a Requirements call and a Design lead each ran through it with
OpenCode 1.19.5. A step, chat, Requirements or Design request for a gateway model on such a harness carries the
connection (`gatewayConnectionFor` in `src/core/harness/connection.mjs`) in place of Claude Code's routing env.

## Turning a front on for a harness

1. Add a model on a provider (Models › Add model › A provider).
2. See what the check would do. It spends nothing:

   ```bash
   node tools/harness-endpoint-probe.mjs qwen my-model
   ```

3. Run it. This makes **one paid call** to the provider:

   ```bash
   node tools/harness-endpoint-probe.mjs qwen my-model --yes
   ```

4. If it prints `reached`, add the front it names to `endpoint.gateway` in that harness's facts file, and run the
   tests. If it fails, it says where: the tool never called the gateway, the provider failed, or the answer was wrong.

## The credential broker and sandboxes

With the credential broker on, Worca holds no model key. A spawn on a gateway model gets a token minted for that
spawn only, in place of the gateway's key; the broker adds the provider's key, and the token is revoked when the
spawn ends (`src/core/harness/broker-route.mjs`). In a sandbox, Copilot and Codex reach the gateway through the
sandbox's model relay, which keeps the key on this machine.

## Cost

For a local spawn on a gateway model with its own tag, the gateway counts the provider's own token figures, and the
run books that count, as it does for sandbox runs. This lets a cost limit count a harness that reports no cost of its
own. It is wired but not used yet: no caller gives a spawn its own gateway tag, and a harness on its own sign-in that
reports no cost (Cursor, for example) is not counted this way.

## How to add a harness

A ninth harness needs these pieces. Worca stops at load if the facts and the registry name different harnesses.

1. **Facts.** Copy one file in `src/shared/harness/facts/` and fill it in: label, the command-line tool and the lowest
   version you checked, the flags Worca sends, efforts, sign-in, sandbox, `endpoint` (leave `gateway` empty) and
   `drivers`. Add it to `src/shared/harness/index.mjs`. The field meanings are listed at the top of that file.
2. **Adapter.** `src/core/engines/<harness>.mjs`: `input(request, hooks)` that reads the request into the tool's own
   input (start from `commonInput` in `src/core/harness/adapter-input.mjs`; `hooks` brings the connected endpoint);
   `run(input)` that spawns the tool through `superviseSpawn` and emits Worca's events (`src/core/engines/events.mjs`);
   a `preflight` that runs the version and flag check (`cli-support.mjs`); `classifyError`. Read `rules` and `access`
   from the request, not Claude Code's options.
3. **Plan.** `src/core/engines/<harness>-plan.mjs`: for every request field, held, partly, worca, dropped or refused.
   Refuse what the tool cannot do safely rather than drop it.
4. **Registry.** Add the adapter, its plan, its `input` and, if it can reach the gateway, `connect`
   (`src/core/engines/gateway-connect.mjs`) to `src/core/engines/index.mjs`.
5. **Tests.** A fake of the tool in `test/helpers/` that answers `--version` and `--help` and records what it was
   handed; snapshot cases in `test/helpers/harness-fakes.mjs` and the `test/harness-snapshot-*` files; then
   `node tools/harness-cli-check.mjs` on a machine with the real tool installed.
6. **No name checks.** Code outside the harness's own files asks the facts, not the name.
   `test/harness-name-guard.test.mjs` fails on a new name comparison.

## What is not checked yet

- Only Claude Code's and OpenCode's fronts are on. The endpoint probe reached the gateway from Codex, Gemini CLI,
  Goose, Qwen Code and Copilot once each (one plain reply, no tool call), which is not enough to switch them on.
- OpenCode on the gateway has not run a whole pipeline from start to finish, only single steps.
- Gemini CLI's ACP driver (`src/core/engines/acp/`) is off by default and was only simulated; see
  `plans/harness-acp-result.md`.
- The flag lists for tools not installed on the machine that built the facts were taken from their documentation.
