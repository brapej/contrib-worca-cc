// src/core/engines/cli-support.mjs — does the installed CLI take what worca sends it? Each adapter is written for one
// CLI version; an older CLI (or a newer one that removed a flag) answers "unknown option" at spawn. This check reads the
// CLI's `--version` and the help of the command worca runs (`codex exec --help`, `goose run --help` …) and compares
// them with the lowest version the adapter was checked on and every flag its argument builder can send. It runs in
// each adapter's run-start check (`preflight`), so a run never starts on a CLI that would refuse its command line.
//
// One reading per binary and help command, kept while the binary file stays the same (path, size and times of the
// file it resolves to): `copilot update` replaces the file, and the next check reads the new one.
// WORCA_SKIP_CLI_CHECK=1 turns a refusal into a warning, for a CLI that hides a flag from its help text.
import { realpathSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { execCli, cliRefusal } from './exec-cli.mjs';

const UNSPAWNABLE = /^(ENOENT|EACCES|EINVAL)$/;

/** `a` is at least `b` (dotted numbers; a pre-release tag ignored). */
export function versionAtLeast(a, b) {
  const n = (v) => String(v).replace(/^[^0-9]*/, '').split(/[.-]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
}

/** The first dotted version number in a `--version` answer ("GitHub Copilot CLI 1.0.6." → "1.0.6"), or null. */
export function parseVersion(text) {
  const m = String(text || '').match(/(\d+\.\d+(?:\.\d+)?)/);
  return m ? m[1] : null;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const flagRe = (flag) => new RegExp(`(^|[\\s,])${esc(flag)}(?=[\\s,=\\[<]|$)`, 'm');

/** Whether a help text names `flag` (`--model <m>`, `-m, --model`, `--resume[=id]`, `--add-dir=<d>` …). */
export function helpHasFlag(help, flag) { return flagRe(flag).test(String(help || '')); }

/** The flags of `flags` a help text does not name, in order. */
export function missingFlags(help, flags) { return (flags || []).filter((f) => !helpHasFlag(help, f)); }

/** Whether a text reads as a help text at all: it names at least one long flag. */
const looksLikeHelp = (help) => /(^|[\s,])--[a-z][a-z0-9-]*/m.test(String(help || ''));

/**
 * The values a help text lists for `flag` ("--reasoning-effort <level>  … (choices: "low", "medium", "high")"), or
 * null when it lists none. The list may wrap over several lines; it ends at the closing parenthesis.
 */
export function flagChoices(help, flag) {
  const text = String(help || '');
  const m = flagRe(flag).exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const c = rest.match(/^[^\n]*?(?:\n(?![ \t]*-)[^\n]*?)*?\(choices:\s*([^)]*)\)/);
  if (!c) return null;
  const values = [...c[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  return values.length ? values : null;
}

/** The file `bin` runs, followed through links, or null when it cannot be found (never throws). */
function binFile(bin, env = process.env) {
  const name = String(bin || '');
  if (!name) return null;
  try {
    if (name.includes('/') || name.includes('\\')) return realpathSync(name);
    const exts = process.platform === 'win32' ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase())] : [''];
    for (const dir of String(env.PATH || process.env.PATH || '').split(delimiter)) {
      if (!dir) continue;
      for (const ext of exts) {
        try { const p = join(dir, name + ext); if (statSync(p).isFile()) return realpathSync(p); } catch { /* next */ }
      }
    }
  } catch { /* unreadable */ }
  return null;
}

/** What makes a reading stale: the file's path, size and times. null when the file cannot be found (never cached). */
function binIdentity(bin, env) {
  const file = binFile(bin, env);
  if (!file) return null;
  try { const s = statSync(file); return `${file}\0${s.size}\0${s.mtimeMs}\0${s.ctimeMs}\0${s.ino}`; } catch { return null; }
}

const cache = new Map();   // key → Promise<reading>
/** Test seam: forget every reading. */
export function _resetCliSupport() { cache.clear(); }

const run = (cli, bin, args, env, timeoutMs) => new Promise((resolve) => {
  execCli(cli, bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, ...(env ? { env } : {}) },
    (err, stdout, stderr) => resolve({ err, out: String(stdout || ''), errOut: String(stderr || '') }));
});

/**
 * The CLI's `--version` and help text, read once per binary file and help command.
 * @returns {Promise<{err:Error|null, version:string|null, versionText:string, help:string|null}>} `err`: the binary
 *   could not run at all (ENOENT …); `help` null when the help command printed nothing readable.
 */
export function readCli({ cli, bin, helpArgs = ['--help'], versionArgs = ['--version'], env = null, timeoutMs = 15000 }) {
  const id = binIdentity(bin, env || process.env);
  const key = id ? `${cli?.id ?? ''}\0${id}\0${versionArgs.join(' ')}\0${helpArgs.join(' ')}` : null;
  if (key && cache.has(key)) return cache.get(key);
  const reading = (async () => {
    const v = await run(cli, bin, versionArgs, env, timeoutMs);
    if (v.err && typeof v.err.code !== 'number') return { err: v.err, version: null, versionText: '', help: null };
    const h = await run(cli, bin, helpArgs, env, timeoutMs);
    // Some CLIs print their help on stderr, or exit non-zero after printing it: the text is what counts. A help command
    // stopped part way (a timeout, a signal) printed only part of it: unreadable, so a flag past the cut never reads as gone.
    const cut = !!(h.err && (h.err.killed || h.err.signal));
    const helpText = `${h.out}\n${h.errOut}`;
    return { err: null, version: v.err ? null : parseVersion(v.out), versionText: v.out.trim(), help: !cut && looksLikeHelp(helpText) ? helpText : null };
  })();
  if (key) {
    cache.set(key, reading);
    // A reading that could not see the help is not kept: the next check asks again.
    reading.then((r) => { if (r.err || r.help == null) cache.delete(key); }, () => cache.delete(key));
  }
  return reading;
}

/** Whether the person turned the check into a warning (WORCA_SKIP_CLI_CHECK=1). */
export function cliCheckSkipped(env = process.env) {
  const v = String(env.WORCA_SKIP_CLI_CHECK ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

/**
 * Does the installed CLI take every flag worca sends, at a version worca was checked on? Never rejects.
 * @param {{cli:object, bin:string, flags:string[], minVersion?:string|null, label?:string, update:string,
 *   install?:string, helpArgs?:string[], versionArgs?:string[], env?:object|null, timeoutMs?:number,
 *   skip?:boolean}} o  `update`: the command that updates the CLI ("copilot update"); `install`: the words a missing
 *   binary's refusal ends with
 * @returns {Promise<{}|{warning:string}|{refusal:string}>}
 *   refusal names the version, the missing flags and the fix: "GitHub Copilot CLI 1.0.6 has no --session-id,
 *   --usage-output-file. Update it to 1.0.92 or newer (copilot update)."
 */
export async function cliSupport({ cli, bin, flags = [], minVersion = null, label = cli?.label || String(bin), update, install,
  helpArgs, versionArgs, env = null, timeoutMs = 15000, skip = cliCheckSkipped() }) {
  const r = await readCli({ cli, bin, helpArgs, versionArgs, env, timeoutMs });
  if (r.err) {
    return UNSPAWNABLE.test(String(r.err.code))
      ? { refusal: cliRefusal({ bin, err: r.err, install: install || `install ${label}` }) }
      : { warning: `could not check which flags ${bin} takes (${r.err.message})` };
  }
  const shown = r.version || r.versionText || 'of an unknown version';
  const fix = `Update it to ${minVersion ? `${minVersion} or newer` : 'the newest version'} (${update})`;
  let refusal = null;
  const warnings = [];
  if (r.help == null) {
    warnings.push(`could not read which flags ${bin} takes (\`${bin} ${(helpArgs || ['--help']).join(' ')}\` printed no flags); worca cannot tell whether it takes every flag it sends`);
  } else {
    const missing = missingFlags(r.help, flags);
    if (missing.length) refusal = `${label} ${shown} has no ${missing.join(', ')}. ${fix}.`;
  }
  // A dev build (`0.0.0-dev-…`) says nothing about the features it has: only its flags are judged.
  const devBuild = /(^|[^0-9.])0\.0\.0-/.test(r.versionText);
  if (!refusal && minVersion && !devBuild) {
    if (!r.version) warnings.push(`could not tell which version ${bin} is (\`${bin} ${(versionArgs || ['--version']).join(' ')}\` said ${JSON.stringify(r.versionText.slice(0, 80))})`);
    else if (!versionAtLeast(r.version, minVersion)) refusal = `${label} ${r.version} is older than ${minVersion}, the oldest version worca supports. ${fix}.`;
  }
  if (refusal) return skip ? { warning: `${refusal} (WORCA_SKIP_CLI_CHECK is set: the run starts anyway)` } : { refusal };
  return warnings.length ? { warning: warnings.join('; ') } : {};
}

/**
 * A run-start check followed by the CLI check: a refusal of the first stands; otherwise the CLI check runs and the
 * warnings of both are joined. `check` is only called when the first did not refuse.
 */
export async function thenCliSupport(first, check) {
  if (first?.refusal) return first;
  const r = (await check()) || {};
  if (r.refusal) return r;
  const w = [first?.warning, r.warning].filter(Boolean);
  return w.length ? { warning: w.join('; ') } : {};
}
