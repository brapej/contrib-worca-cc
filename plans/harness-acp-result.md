# Gemini CLI over ACP: result

Step 11 of the harness contract built a second way to drive Gemini CLI: over the Agent Client Protocol (`gemini --acp`),
where Gemini asks before each action and worca answers from the step's rules. This page records what was checked. It
also decides later whether another harness gets the same driver.

**Status: built and simulated, not checked live.** No Gemini CLI was installed or run while this was built. Every row
below marked *simulated* passed against `test/helpers/fake-acp-agent.mjs`, a stand-in that speaks ACP the way the
protocol describes. None of them says what the real Gemini CLI does.

The driver stays off. Gemini runs on its CLI driver unless `settings.json` says:

```json
{ "engines": { "gemini": { "driver": "acp" } } }
```

A chat always stays on the CLI driver.

## Checklist

| # | Question | Result |
|---|---|---|
| 1 | Does it ask before shell, file write, MCP and web actions? Measure each. | Not checked live. Simulated: a command, a write, a fetch and an MCP call each reach `session/request_permission`, and worca answers each one (`test/acp-driver.test.mjs`). |
| 2 | Does it honour a deny, and not route around it with another tool? | Not checked live. Simulated: a denied `git push` is rejected, logged, and the turn goes on. Whether the real CLI then tries another tool is the open question. |
| 3 | Does sign-in work with no person present? | Not checked. |
| 4 | Can the model and effort be chosen? | Model: `--model` is passed (simulated). Effort: not wired under ACP yet. |
| 5 | Do MCP servers attach through `session/new`? | Simulated: stdio and http servers are sent in ACP's shape. Not checked live. |
| 6 | Does resume work? | Simulated: `session/load` with the stored id; a gone session starts fresh before any output, never in a locked-down chat. Not checked live. |
| 7 | Is usage reported, or metered at the gateway? | Simulated: a `usage` update reaches the result. Gemini's real ACP usage shape is not known; gateway metering applies only once Gemini reaches the gateway. |
| 8 | Is it stable over 20 runs? | Not checked. |
| 9 | Is the protocol version pinned? | Yes: `ACP_PROTOCOL_VERSION = 1` in `src/core/engines/acp/client.mjs`; any other version is refused at `initialize`. |

## Not built yet

- The admin policy file as a second layer, and the stop on a policy load error.
- Sharing the scratch folder with the agent user.
- The quota note on the session event.
- A switch on the Gemini tile of Models › Catalogue. Today the setting is set in `settings.json` only.
- Extra folders (`addDirs`, `writableDirs`) and the effort are not passed to Gemini under ACP.
- A `.gemini/settings.json` the CLI driver left in the checkout is not removed, so Gemini would load its MCP servers
  beside the ones `session/new` sends.
- The run-start CLI check does not ask whether this Gemini has `--acp`; the driver gives up after 30 seconds without an
  answer to `initialize`.
- The plan check at run start does not know the driver yet, so a read-only step on Gemini is still refused there,
  even though the ACP plan holds it.

## The live run still to do

Install Gemini CLI, sign in, set the driver to `acp`, and run one step under a guardrail set that denies `git push`, on
both drivers. Then fill in rows 1 to 8.
