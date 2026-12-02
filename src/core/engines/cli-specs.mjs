// src/core/engines/cli-specs.mjs — per-engine facts the shared CLI resolver
// (src/core/cli-resolve.mjs) needs on Windows. Pure data: where an npm install
// keeps the package's native .exe relative to its `.cmd` shim, and the texts for
// the cases it cannot resolve. The candidate paths are an optimisation — a shim
// that names a node entry script still resolves to `node <script>` without them.
import { join, dirname } from 'node:path';

/** npm's global layout for Claude Code: the postinstall copies the platform
 *  binary over a ~500-byte text placeholder at this path, next to the shim. */
export const NPM_CLAUDE_EXE_SEGMENTS = Object.freeze(['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe']);

const seg = (path) => Object.freeze(path.split('/'));

export const CLAUDE_CLI = Object.freeze({
  id: 'claude', label: 'Claude Code', envVar: 'WORCA_CLAUDE_BIN',
  candidates: Object.freeze([NPM_CLAUDE_EXE_SEGMENTS]),
  // Supported Claude (>= 2.1) is always native; a node-launched shim is not a layout we know.
  allowNode: false,
  placeholderHint: (p) => `Worca would run the package's native binary instead, but ${p} is still npm's placeholder — ` +
    `the package's postinstall did not run (--ignore-scripts / --omit=optional). Run: node ${join(dirname(dirname(p)), 'install.cjs')}, ` +
    'or reinstall Claude Code without those flags.',
  noNativeHint: 'Install the native Windows build (irm https://claude.ai/install.ps1 | iex), or set WORCA_CLAUDE_BIN to the full path of claude.exe.',
});

export const COPILOT_CLI = Object.freeze({
  id: 'copilot', label: 'GitHub Copilot CLI', envVar: 'WORCA_COPILOT_BIN',
  candidates: Object.freeze([
    seg('node_modules/@github/copilot/node_modules/@github/copilot-win32-{arch}/copilot.exe'),
    seg('node_modules/@github/copilot-win32-{arch}/copilot.exe'),
  ]),
  allowNode: true,
});

export const CODEX_CLI = Object.freeze({
  id: 'codex', label: 'Codex CLI', envVar: 'WORCA_CODEX_BIN',
  candidates: Object.freeze([
    seg('node_modules/@openai/codex/node_modules/@openai/codex-win32-{arch}/vendor/{triple}/codex/codex.exe'),
    seg('node_modules/@openai/codex-win32-{arch}/vendor/{triple}/codex/codex.exe'),
    seg('node_modules/@openai/codex/vendor/{triple}/codex/codex.exe'),
  ]),
  allowNode: true,
});

export const OPENCODE_CLI = Object.freeze({
  id: 'opencode', label: 'OpenCode', envVar: 'WORCA_OPENCODE_BIN',
  candidates: Object.freeze([
    // 1.x (npm opencode-ai) and 2.x (npm @opencode/cli, whose platform packages own the native .exe).
    seg('node_modules/opencode-ai/node_modules/opencode-windows-{arch}/bin/opencode.exe'),
    seg('node_modules/opencode-windows-{arch}/bin/opencode.exe'),
    seg('node_modules/@opencode/cli/node_modules/@opencode/cli-windows-{arch}/bin/opencode.exe'),
    seg('node_modules/@opencode/cli-windows-{arch}/bin/opencode.exe'),
  ]),
  allowNode: true,
});

export const GEMINI_CLI = Object.freeze({ id: 'gemini', label: 'Gemini CLI', envVar: 'WORCA_GEMINI_BIN', candidates: Object.freeze([]), allowNode: true });
export const QWEN_CLI = Object.freeze({ id: 'qwen', label: 'Qwen Code', envVar: 'WORCA_QWEN_BIN', candidates: Object.freeze([]), allowNode: true });
export const GOOSE_CLI = Object.freeze({ id: 'goose', label: 'Goose CLI', envVar: 'WORCA_GOOSE_BIN', candidates: Object.freeze([]), allowNode: true });
export const CURSOR_CLI = Object.freeze({ id: 'cursor', label: 'Cursor CLI', envVar: 'WORCA_CURSOR_BIN', candidates: Object.freeze([]), allowNode: true });

export const ENGINE_CLIS = Object.freeze({
  claude: CLAUDE_CLI, codex: CODEX_CLI, copilot: COPILOT_CLI, cursor: CURSOR_CLI,
  gemini: GEMINI_CLI, qwen: QWEN_CLI, goose: GOOSE_CLI, opencode: OPENCODE_CLI,
});

// ── what each adapter sends, checked before a run (cli-support.mjs) ─────────
// The lowest version each adapter was checked on and every flag its argument builder can send. Pure data, kept here
// (import-free) so a test's stand-in CLI can print them without loading an adapter.

// codex: checked on codex-cli 0.146 and 0.154 (engines/codex.mjs). The run flags are read from `codex exec --help`;
// `--ignore-rules` and `-i` ride a chat only, which codexAskSupport checks.
export const CODEX_MIN_VERSION = '0.146';
export const CODEX_CLI_FLAGS = Object.freeze(['--json', '--skip-git-repo-check', '--ignore-user-config', '--sandbox', '-c', '--disable', '-m', '--add-dir']);
export const CODEX_CHAT_ONLY_FLAGS = Object.freeze(['--ignore-rules', '-i']);
export const CODEX_UPDATE = 'npm i -g @openai/codex';

// copilot: checked on @github/copilot 1.0.92 and 1.0.100 (engines/copilot.mjs).
export const COPILOT_MIN_VERSION = '1.0.92';
export const COPILOT_CLI_FLAGS = Object.freeze([
  '--output-format', '--allow-tool', '--allow-all-urls', '--no-ask-user', '--no-auto-update', '--no-color', '--disable-builtin-mcps',
  '--disallow-temp-dir', '--no-custom-instructions', '--session-id', '--resume', '--model', '--reasoning-effort', '--agent', '--add-dir',
  '--additional-mcp-config', '--disable-mcp-server', '--available-tools', '--excluded-tools', '--deny-tool', '--usage-output-file',
]);
export const COPILOT_UPDATE = 'copilot update';

// cursor: no lowest version, none of the adapter's facts is verified yet (engines/cursor.mjs).
export const CURSOR_CLI_FLAGS = Object.freeze(['-p', '--output-format', '--force', '--approve-mcps', '--model', '--resume']);
export const CURSOR_MIN_VERSION = null;
export const CURSOR_UPDATE = 'cursor-agent update';

// gemini: checked on @google/gemini-cli 0.63.0 (engines/gemini.mjs). The chat-only flags are checked by geminiAskSupport.
export const GEMINI_MIN_VERSION = '0.63.0';
export const GEMINI_CLI_FLAGS = Object.freeze(['--output-format', '--approval-mode', '--session-id', '--resume', '--model', '--admin-policy', '--include-directories', '--allowed-mcp-server-names']);
export const GEMINI_CHAT_ONLY_FLAGS = Object.freeze(['--extensions']);
export const GEMINI_UPDATE = 'npm i -g @google/gemini-cli';

// qwen: checked on @qwen-code/qwen-code 0.25.0 (engines/qwen.mjs). The chat-only flags are checked by qwenAskSupport.
export const QWEN_MIN_VERSION = '0.25.0';
export const QWEN_CLI_FLAGS = Object.freeze(['--output-format', '--approval-mode', '--session-id', '--resume', '--model', '--append-system-prompt', '--include-directories', '--allowed-mcp-server-names']);
export const QWEN_CHAT_ONLY_FLAGS = Object.freeze(['--core-tools', '--exclude-tools']);
export const QWEN_UPDATE = 'npm i -g @qwen-code/qwen-code';

// goose: checked on goose 1.54.0 (engines/goose.mjs); the flags are read from `goose run --help`.
export const GOOSE_MIN_VERSION = '1.54.0';
export const GOOSE_CLI_FLAGS = Object.freeze(['-q', '--output-format', '--no-profile', '--with-builtin', '--provider', '--model', '--system',
  '--with-extension', '--resume', '--name', '-i']);
export const GOOSE_UPDATE = 'goose update';

// opencode: checked on 1.18.23 and 2.3.2 (engines/opencode.mjs); each major has its own flags, read from `opencode run --help`.
export const OPENCODE_MIN_VERSION = '1.18.23';
export const OPENCODE_MIN_V2 = '2.3.2';
export const OPENCODE_CLI_FLAGS = Object.freeze(['--format', '--auto', '--pure', '--print-logs', '--log-level', '--agent', '-m', '--variant', '-s']);
export const OPENCODE_CLI_FLAGS_V2 = Object.freeze(['--format', '--auto', '--standalone', '--agent', '-m', '-s']);
export const OPENCODE_UPDATE = 'opencode upgrade';
