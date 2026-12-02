// src/core/engines/cli-specs.mjs — per-engine facts the shared CLI resolver
// (src/core/cli-resolve.mjs) needs on Windows. Pure data: where an npm install
// keeps the package's native .exe relative to its `.cmd` shim, and the texts for
// the cases it cannot resolve. The candidate paths are an optimisation — a shim
// that names a node entry script still resolves to `node <script>` without them.
import { join, dirname } from 'node:path';
import { HARNESS_FACTS } from '../../shared/harness/index.mjs';

/** npm's global layout for Claude Code: the postinstall copies the platform
 *  binary over a ~500-byte text placeholder at this path, next to the shim. */
export const NPM_CLAUDE_EXE_SEGMENTS = Object.freeze(['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe']);

const seg = (path) => Object.freeze(path.split('/'));

export const CLAUDE_CLI = Object.freeze({
  id: 'claude', label: HARNESS_FACTS.claude.cli.label, envVar: HARNESS_FACTS.claude.cli.envVar,
  candidates: Object.freeze([NPM_CLAUDE_EXE_SEGMENTS]),
  // Supported Claude (>= 2.1) is always native; a node-launched shim is not a layout we know.
  allowNode: HARNESS_FACTS.claude.cli.allowNode,
  placeholderHint: (p) => `Worca would run the package's native binary instead, but ${p} is still npm's placeholder — ` +
    `the package's postinstall did not run (--ignore-scripts / --omit=optional). Run: node ${join(dirname(dirname(p)), 'install.cjs')}, ` +
    'or reinstall Claude Code without those flags.',
  noNativeHint: 'Install the native Windows build (irm https://claude.ai/install.ps1 | iex), or set WORCA_CLAUDE_BIN to the full path of claude.exe.',
});

/** A harness's CLI spec from its facts (src/shared/harness/facts): its label, its variable, the npm layout's native
 *  .exe candidates on Windows, and whether a node-launched shim is a layout it has. */
const specOf = (name, extra = {}) => {
  const c = HARNESS_FACTS[name].cli;
  return Object.freeze({ id: name, label: c.label, envVar: c.envVar, candidates: Object.freeze(c.windows.map(seg)), allowNode: c.allowNode, ...extra });
};

export const COPILOT_CLI = specOf('copilot');
export const CODEX_CLI = specOf('codex');
export const OPENCODE_CLI = specOf('opencode');
export const GEMINI_CLI = specOf('gemini');
export const QWEN_CLI = specOf('qwen');
export const GOOSE_CLI = specOf('goose');
export const CURSOR_CLI = specOf('cursor');

export const ENGINE_CLIS = Object.freeze({
  claude: CLAUDE_CLI, codex: CODEX_CLI, copilot: COPILOT_CLI, cursor: CURSOR_CLI,
  gemini: GEMINI_CLI, qwen: QWEN_CLI, goose: GOOSE_CLI, opencode: OPENCODE_CLI,
});

// ── what each adapter sends, checked before a run (cli-support.mjs) ─────────
// The lowest version each adapter was checked on and every flag its argument builder can send, from the facts
// (src/shared/harness/facts/<name>.mjs `cli`). The chat-only flags ride a chat only, which each askSupport checks.
const cli = (n) => HARNESS_FACTS[n].cli;
export const CODEX_MIN_VERSION = cli('codex').minVersion;
export const CODEX_CLI_FLAGS = cli('codex').flags;
export const CODEX_CHAT_ONLY_FLAGS = cli('codex').chatOnlyFlags;
export const CODEX_UPDATE = cli('codex').update;
export const COPILOT_MIN_VERSION = cli('copilot').minVersion;
export const COPILOT_CLI_FLAGS = cli('copilot').flags;
export const COPILOT_UPDATE = cli('copilot').update;
export const CURSOR_CLI_FLAGS = cli('cursor').flags;
export const CURSOR_MIN_VERSION = cli('cursor').minVersion;
export const CURSOR_UPDATE = cli('cursor').update;
export const GEMINI_MIN_VERSION = cli('gemini').minVersion;
export const GEMINI_CLI_FLAGS = cli('gemini').flags;
export const GEMINI_CHAT_ONLY_FLAGS = cli('gemini').chatOnlyFlags;
export const GEMINI_UPDATE = cli('gemini').update;
export const QWEN_MIN_VERSION = cli('qwen').minVersion;
export const QWEN_CLI_FLAGS = cli('qwen').flags;
export const QWEN_CHAT_ONLY_FLAGS = cli('qwen').chatOnlyFlags;
export const QWEN_UPDATE = cli('qwen').update;
export const GOOSE_MIN_VERSION = cli('goose').minVersion;
export const GOOSE_CLI_FLAGS = cli('goose').flags;
export const GOOSE_UPDATE = cli('goose').update;
export const OPENCODE_MIN_VERSION = cli('opencode').minVersion;
export const OPENCODE_MIN_V2 = cli('opencode').minVersionV2;
export const OPENCODE_CLI_FLAGS = cli('opencode').flags;
export const OPENCODE_CLI_FLAGS_V2 = cli('opencode').flagsV2;
export const OPENCODE_UPDATE = cli('opencode').update;
