#!/usr/bin/env node
// tools/harness-endpoint-probe.mjs — does a harness CLI reach a catalog model through worca's gateway? The check a person
// runs once before switching a harness's gateway front on in its facts (src/shared/harness/facts/<harness>.mjs,
// `endpoint.gateway`; the harness contract C4, step 9). It runs ONE read-only step on the installed CLI, pointed at the
// gateway by the adapter's connect() (engines/gateway-connect.mjs), asks for one word, and reports whether the CLI's
// call reached the gateway, whether the provider answered, and whether the word came back.
//   node tools/harness-endpoint-probe.mjs <harness> <catalog model id>          says what it would do; spends nothing
//   node tools/harness-endpoint-probe.mjs <harness> <catalog model id> --yes    runs it: one paid call to the provider
//   --bin <path>   the CLI to run (default: the harness's own)     --json   the result as JSON
import { pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harnessNames, factsOf } from '../src/shared/harness/index.mjs';
import { GATEWAY_FRONT_OF } from '../src/core/engines/gateway-connect.mjs';

const WORD = 'PONG';
const PROMPT = `Answer with the single word ${WORD} and nothing else. Do not use any tool.`;

/**
 * Probe `harness` on catalog model `model` through the gateway. Without `yes` nothing runs: `{ ran: false, plan }`.
 * @returns {Promise<{ harness, model, front, ran:boolean, plan?:string, reached?:boolean, answered?:boolean, word?:boolean, error?:string, verdict?:string, factsLine?:string }>}
 */
export async function probeEndpoint({ harness, model, bin, yes = false } = {}) {
  if (!harnessNames.includes(harness)) throw new Error(`unknown harness ${JSON.stringify(harness)} (${harnessNames.join(', ')})`);
  const front = GATEWAY_FRONT_OF[harness];
  if (!front) throw new Error(`${harness} reaches no gateway front (Claude Code's is checked already; Cursor has none)`);
  const { connectionFor } = await import('../src/core/harness/connection.mjs');
  const connection = connectionFor(model, harness);
  if (connection.kind !== 'endpoint' || connection.via !== 'gateway') {
    throw new Error(`${JSON.stringify(model)} is not a catalog model worca's gateway serves (add it on the Models page with a provider)`);
  }
  const base = { harness, model, front };
  if (!yes) {
    return { ...base, ran: false, plan: `would run ${factsOf(harness).label} once, read-only, on ${model} (${connection.provider}) through the gateway's ${front} front: one paid call to ${connection.provider}. Add --yes to run it.` };
  }
  const { startBridge } = await import('../src/core/bridge/server.mjs');
  const { bridgeCallsFor, forgetBridgeTag } = await import('../src/core/bridge/telemetry.mjs');
  const { runStep } = await import('../src/core/harness/run-step.mjs');
  const { textCallRequest, readOnlyHolds } = await import('../src/core/harness/presets.mjs');
  const { getEngine } = await import('../src/core/engines/index.mjs');
  const { withRequest } = await import('../src/core/harness/request.mjs');
  await startBridge();
  const tag = `probe-${process.pid}-${Date.now().toString(36)}`;
  const cwd = mkdtempSync(join(tmpdir(), 'worca-endpoint-probe-'));
  let text = ''; let error = null;
  try {
    // Read-only where the harness holds it; the others run in a throwaway folder, told to use no tool.
    const level = readOnlyHolds(harness, getEngine) ? 'read' : 'write';
    const request = withRequest(textCallRequest({ harness, cwd, prompt: PROMPT, model, ...(bin ? { bin } : {}), level }),
      { workspace: { git: false }, model: { connection: { ...connection, unchecked: true } }, billing: { runId: tag } });
    const r = await runStep(request);
    text = String(r?.text ?? r?.result ?? '');
  } catch (err) { error = String(err?.message || err); } finally { rmSync(cwd, { recursive: true, force: true }); }
  const calls = bridgeCallsFor(tag);
  forgetBridgeTag(tag);
  const reached = calls.initiated + calls.continued + calls.errors > 0;
  const answered = calls.initiated + calls.continued > 0 && calls.errors === 0;
  const word = new RegExp(`\\b${WORD}\\b`).test(text);
  const ok = reached && answered && word && !error;
  return { ...base, ran: true, reached, answered, word, ...(error ? { error } : {}),
    verdict: ok ? 'reached' : !reached ? 'the CLI never called the gateway' : !answered ? 'the provider failed the call' : `the answer was not ${WORD}`,
    ...(ok ? { factsLine: `src/shared/harness/facts/${harness}.mjs: endpoint.gateway gets '${front}' (checked ${new Date().toISOString().slice(0, 10)} on ${model})` } : {}) };
}

function argOf(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const [harness, model] = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--bin');
  probeEndpoint({ harness, model, bin: argOf(argv, '--bin'), yes: argv.includes('--yes') }).then((r) => {
    if (argv.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
    else if (!r.ran) process.stdout.write(`${r.plan}\n`);
    else process.stdout.write(`${r.harness} on ${r.model} (${r.front}): ${r.verdict}${r.error ? `\n  ${r.error}` : ''}${r.factsLine ? `\n  next: ${r.factsLine}` : ''}\n`);
    process.exit(r.ran && r.verdict !== 'reached' ? 1 : 0);
  }, (err) => { process.stderr.write(`${err.message}\n`); process.exit(2); });
}
