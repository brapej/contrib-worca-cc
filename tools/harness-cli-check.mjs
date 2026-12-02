#!/usr/bin/env node
// tools/harness-cli-check.mjs — does each installed harness CLI take what worca sends it? For every harness except
// Claude Code it prints the CLI's version, the flags worca sends that its help does not name, and the verdict the
// run-start check gives (src/core/engines/cli-support.mjs): supported, refused with the fix, or a warning. A CLI that
// is not installed is listed as such. Read-only: it runs only `--version` and `--help` of each CLI.
//   node tools/harness-cli-check.mjs          a table on stdout; exit 1 when an installed CLI is refused
//   node tools/harness-cli-check.mjs --json   the same rows as JSON
import { pathToFileURL } from 'node:url';
import { readCli, missingFlags } from '../src/core/engines/cli-support.mjs';
import { ENGINE_CLIS } from '../src/core/engines/cli-specs.mjs';
import { cliNotInstalled } from '../src/core/cli-resolve.mjs';
import * as codex from '../src/core/engines/codex.mjs';
import * as copilot from '../src/core/engines/copilot.mjs';
import * as cursor from '../src/core/engines/cursor.mjs';
import * as gemini from '../src/core/engines/gemini.mjs';
import * as qwen from '../src/core/engines/qwen.mjs';
import * as goose from '../src/core/engines/goose.mjs';
import * as opencode from '../src/core/engines/opencode.mjs';

/** Per harness: its binary, the help command worca reads, the flags and lowest version for the CLI's version, and the check. */
const HARNESSES = [
  { name: 'codex', bin: codex.CODEX_DEFAULT_BIN, helpArgs: ['exec', '--help'], flags: () => codex.CODEX_CLI_FLAGS, min: () => codex.CODEX_MIN_VERSION, check: (bin) => codex.codexCliSupport({ bin }) },
  { name: 'copilot', bin: copilot.COPILOT_DEFAULT_BIN, env: { ...process.env, COPILOT_AUTO_UPDATE: 'false' }, flags: () => copilot.COPILOT_CLI_FLAGS, min: () => copilot.COPILOT_MIN_VERSION, check: (bin) => copilot.copilotCliSupport({ bin }) },
  { name: 'cursor', bin: cursor.cursorDefaultBin(), flags: () => cursor.CURSOR_CLI_FLAGS, min: () => cursor.CURSOR_MIN_VERSION, check: (bin) => cursor.cursorCliSupport({ bin }) },
  { name: 'gemini', bin: gemini.geminiDefaultBin(), flags: () => gemini.GEMINI_CLI_FLAGS, min: () => gemini.GEMINI_MIN_VERSION, check: (bin) => gemini.geminiCliSupport({ bin }) },
  { name: 'qwen', bin: qwen.qwenDefaultBin(), flags: () => qwen.QWEN_CLI_FLAGS, min: () => qwen.QWEN_MIN_VERSION, check: (bin) => qwen.qwenCliSupport({ bin }) },
  { name: 'goose', bin: goose.gooseDefaultBin(), helpArgs: ['run', '--help'], flags: () => goose.GOOSE_CLI_FLAGS, min: () => goose.GOOSE_MIN_VERSION, check: (bin) => goose.gooseCliSupport({ bin }) },
  { name: 'opencode', bin: opencode.opencodeDefaultBin(), helpArgs: ['run', '--help'], env: { ...process.env, OPENCODE_DISABLE_AUTOUPDATE: '1' },
    flags: (v) => (Number.parseInt(String(v || ''), 10) >= 2 ? opencode.OPENCODE_CLI_FLAGS_V2 : opencode.OPENCODE_CLI_FLAGS),
    min: (v) => (Number.parseInt(String(v || ''), 10) >= 2 ? opencode.OPENCODE_MIN_V2 : opencode.OPENCODE_MIN_VERSION), check: (bin) => opencode.opencodeCliSupport({ bin }) },
];

/** One row per harness: {harness, bin, installed, version, lowest, missing, verdict, reason}. */
export async function checkHarnessClis({ only = null } = {}) {
  const rows = [];
  for (const h of HARNESSES) {
    if (only && !only.includes(h.name)) continue;
    const cli = ENGINE_CLIS[h.name];
    if (cliNotInstalled(h.bin, cli, cli.label)) {
      rows.push({ harness: h.name, bin: h.bin, installed: false, version: null, lowest: h.min(null), missing: [], verdict: 'not installed', reason: null });
      continue;
    }
    const r = await readCli({ cli, bin: h.bin, helpArgs: h.helpArgs, env: h.env || null });
    const verdict = await h.check(h.bin);
    rows.push({
      harness: h.name, bin: h.bin, installed: true, version: r.version || r.versionText || null, lowest: h.min(r.version),
      missing: r.help ? missingFlags(r.help, h.flags(r.version)) : [],
      verdict: verdict.refusal ? 'refused' : verdict.warning ? 'warning' : 'supported', reason: verdict.refusal || verdict.warning || null,
    });
  }
  return rows;
}

function table(rows) {
  const lines = rows.map((r) => [r.harness, r.installed ? (r.version || '?') : '-', r.lowest || '-', r.missing.length ? r.missing.join(' ') : '-', r.verdict]);
  const head = ['harness', 'version', 'lowest', 'missing flags', 'verdict'];
  const w = head.map((h, i) => Math.max(h.length, ...lines.map((l) => String(l[i]).length)));
  const fmt = (l) => l.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd();
  const out = [fmt(head), fmt(w.map((n) => '-'.repeat(n))), ...lines.map(fmt)];
  for (const r of rows) if (r.reason) out.push('', `${r.harness}: ${r.reason}`);
  return out.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await checkHarnessClis();
  process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(rows, null, 2)}\n` : `${table(rows)}\n`);
  process.exitCode = rows.some((r) => r.verdict === 'refused') ? 1 : 0;
}
