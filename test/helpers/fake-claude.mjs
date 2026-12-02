// test/helpers/fake-claude.mjs — a stand-in `claude` binary (a node script) for the spawn snapshot tests: it records its
// argv, stdin, env, cwd and the files the runner stages for it (`--append-system-prompt-file`, `--system-prompt-file`,
// `--settings`, `--agents` as a file), which the runner deletes on exit, then answers like a finished run.
// Lifted from test/claude-argv-snapshot.test.mjs and test/spawn-args.test.mjs.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @param {string} dir  where the script and its record go
 * @param {{reply?:string, sessionId?:string}} [o]
 * @returns {{bin:string, record:()=>({args:string[], stdin:string, files:object, env:object, cwd:string}|null), clear:()=>void}}
 */
export function fakeClaude(dir, { reply = 'ok', sessionId = 'sess-fake' } = {}) {
  const bin = join(dir, 'claude');
  const rec = join(dir, 'claude-record.json');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { process.stdout.write('2.1.319 (Claude Code)\\n'); process.exit(0); }
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
const files = {};
for (const flag of ['--append-system-prompt-file', '--system-prompt-file', '--settings', '--agents']) {
  const i = args.indexOf(flag);
  if (i >= 0 && fs.existsSync(args[i + 1])) files[flag] = fs.readFileSync(args[i + 1], 'utf8');
}
fs.writeFileSync(${JSON.stringify(rec)}, JSON.stringify({ args, stdin, files, env: process.env, cwd: process.cwd() }));
process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: ${JSON.stringify(sessionId)} }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(reply)}, total_cost_usd: 0 }) + '\\n');
`, 'utf8');
  chmodSync(bin, 0o755);
  return {
    bin,
    record: () => (existsSync(rec) ? JSON.parse(readFileSync(rec, 'utf8')) : null),
    clear: () => rmSync(rec, { force: true }),
  };
}
