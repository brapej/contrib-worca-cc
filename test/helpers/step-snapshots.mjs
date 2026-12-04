// test/helpers/step-snapshots.mjs — the step cases of the harness snapshot net (test/harness-snapshot-steps-*.test.mjs):
// what each harness CLI other than Claude Code receives for a pipeline step, through the real executor (prepare ->
// runOpts -> runClaude -> the adapter) against each harness's fake CLI: a read-write step under guardrail rules, a
// fan-out step, a step with an MCP server, and a resumed step. Pinned per case: argv, stdin, cwd, the config files the
// adapter writes for the CLI, the env it adds, and the two option shapes on the way (spawn-snapshot.mjs). Claude Code
// steps are pinned by test/claude-argv-snapshot.test.mjs.
//
// Regenerating (after a DELIBERATE change, review the diff):
//   UPDATE_ARGV_SNAPSHOTS=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-steps-*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './temp-home.mjs';
import { projectKey } from '../../src/core/store.mjs';
import { loadAgentRegistry } from '../../src/core/agent-registry.mjs';
import { registryPortsFn } from '../../src/core/graph/registry-ports.mjs';
import { buildSystemPrompt, resolveAgentBody } from '../../src/core/phases.mjs';
import { buildAgentPrompt, allocateOutputs, allocateVerdict, expandsOutputPort, runAgentExecution } from '../../src/core/graph/executor.mjs';
import { REPO, tapRunner } from './spawn-snapshot.mjs';
import { HARNESS_FAKES, snapshotEnv, caseDir, caseScrubber, assertCase } from './harness-fakes.mjs';

const POSIX = process.platform === 'win32' ? { skip: 'the fake CLIs are POSIX shell or node scripts' } : {};

const AGENTS_DIR = join(REPO, 'agents');
const REGISTRY = loadAgentRegistry(AGENTS_DIR, { userAgentsDir: null, includePlugins: false });
const portsFn = registryPortsFn(REGISTRY);

/**
 * Register the step cases of `harnesses` (names in HARNESS_FAKES) on the calling test file. One file per few harnesses
 * keeps each file inside the suite guard's time budget (tools/suite-guard.mjs).
 * @param {string[]} harnesses
 * @param {{after:Function, afterEach:Function}} hooks
 */
export function defineStepSnapshots(harnesses, { after, afterEach }) {
  useTempHome(after);
  const scratch = [];
  const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); scratch.push(d); return d; };
  after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

  const projectDir = tmp('worca-hsnap-proj-');
  const pipelineDir = tmp('worca-hsnap-pipe-');
  const fakeDir = tmp('worca-hsnap-fake-');
  const cleanEnv = snapshotEnv(afterEach);

  const RULES = { deny: ['Bash(git push:*)', 'Bash(curl:*)', 'Read(~/.ssh/**)', 'Edit(/etc/**)', 'WebFetch', 'mcp__github__delete_repo'] };

  function ctxFor(key, { harnessOpts = {}, extra = {}, fanOut } = {}) {
    const meta = REGISTRY[key];
    const node = { id: `n_${key}`, kind: 'agent', key, x: 0, y: 0, config: {}, fanOut: fanOut ?? !!meta.fanOut, agentPrompt: `You are ${meta.displayName}.`, tools: [] };
    const ports = portsFn(node);
    let v = 0;
    const runCtx = { pipelineDir, projectDir, baseName: 'feature', datePrefix: '01-01-26', workspaceKey: null, duplicateKey: false, slice: null, planVersion: () => { v += 1; return v; } };
    const bindings = {};
    for (const port of (ports.inputs || []).filter((p) => p.id !== 'await' && p.required)) {
      bindings[port.id] = port.type === 'void' ? { seq: 1, type: 'void' } : { seq: 1, type: port.type, path: `/abs/${port.id}.${port.type === 'json' ? 'json' : 'md'}` };
    }
    const executionId = `x:${node.id}:2`;
    return {
      node, nodeId: node.id, ports, meta, bindings, trigger: { wireIds: [], freshPorts: Object.keys(bindings) },
      ordinal: 2, cycle: 2, executionId, runCtx, slice: null,
      outputs: allocateOutputs({ node, ports, executionId, ordinal: 2, runCtx }),
      verdict: allocateVerdict({ node, ports, ordinal: 2, runCtx }),
      expandsPort: expandsOutputPort({ id: 'wf', nodes: [node], wires: [] }, portsFn, node.id),
      projectDir, pipelineDir, taskPrompt: 'BUILD THE THING', toolInstruction: 'TOOLS', checkpointRef: 'abc1234', extras: [], workspace: null, runRoot: null,
      template: { id: 'wf', nodes: [node], wires: [] }, priorAnswers: [], agentPrompts: {},
      harnessOpts: { mock: false, ...harnessOpts },
      ...extra,
    };
  }

  /** The cases every harness runs. */
  function cases(h) {
    const mcpDir = tmp('worca-hsnap-mcp-');
    const mcpConfigPath = join(mcpDir, 'mcp.json');
    writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { github: { command: 'gh-mcp', args: ['--stdio'], env: { GITHUB_TOKEN: '${MCPSECRET_GITHUB}' } } } }));
    return {
      'rw-rules': { key: 'implementer', fanOut: false, harnessOpts: { permissionRules: RULES, envScrub: true, envAllowlist: ['SSH_AUTH_SOCK'], effort: 'high' } },
      'fan-out': { key: 'implementer', fanOut: true, harnessOpts: {} },
      mcp: { key: 'implementer', fanOut: false, harnessOpts: { envScrub: true }, extra: { mcpConfigPath, mcpServerGrants: ['mcp__github'], mcpEnv: { MCPSECRET_GITHUB: 'gh-secret' }, mcpRedact: ['gh-secret'] }, subs: [[mcpDir, '<MCP_DIR>']] },
      resume: { key: 'implementer', fanOut: false, harnessOpts: {}, extra: { resumeSessionId: h.resume } },
    };
  }

  for (const harness of harnesses) {
    const h = HARNESS_FAKES[harness];
    for (const [name, c] of Object.entries(cases(h))) {
      test(`${harness}: ${name} step`, POSIX, async () => {
        cleanEnv();
        const dir = caseDir(fakeDir, `${harness}-${name}`);
        const fake = h.make(dir);
        const ctx = ctxFor(c.key, { fanOut: c.fanOut, harnessOpts: { engine: harness, bin: fake.bin, model: h.model, ...c.harnessOpts }, extra: c.extra });
        const tap = await tapRunner(() => runAgentExecution(ctx));
        const rec = h.read(fake);
        assert.ok(rec, `${harness} ${name}: the fake CLI was spawned (${tap.error?.message || 'no error'})`);
        const prompt = buildAgentPrompt(ctx);
        const systemPrompt = buildSystemPrompt(ctx.toolInstruction, resolveAgentBody(ctx, c.key), c.key, ctx.workspace, ctx.memoryBlock);
        const scrub = caseScrubber([
          ...(c.subs || []), ['gh-secret', '<SECRET>'], [systemPrompt, '<SYSTEM_PROMPT>'], [prompt, '<PROMPT>'],
          [pipelineDir, '<PIPELINE_DIR>'], [projectDir, '<PROJECT_DIR>'], [projectKey(projectDir), '<STORE_KEY>'], [dir, '<FAKE_DIR>'],
        ]);
        assertCase({ harness, name: `step-${name}`, rec, tap, scrub, leaks: [...scratch, 'gh-secret'] });
      });
    }
  }
}
