// test/helpers/spawn-snapshot.mjs — record, normalise and compare what a harness CLI receives (argv, stdin, the files the
// adapter writes for it, the env it adds) and the two option shapes on the way there: what a caller hands the runner
// and what the adapter's `run` gets. Lifted from test/claude-argv-snapshot.test.mjs and shared by the
// test/harness-snapshot-*.test.mjs files, which pin every harness and every kind of caller so the harness contract
// work can prove each change leaves every command line as it was.
//
// Fixtures: test/fixtures/argv-snapshots/<harness>/<case>.json (the CLI's side) and
// test/fixtures/option-snapshots/{caller,request,adapter}/<case>.json (the options on the way). Two switches regenerate
// them, so a change to how callers build their calls can never also accept a change to what a CLI gets:
//   UPDATE_ARGV_SNAPSHOTS=1    the CLI's side (what must not change while callers and adapters move onto requests)
//   UPDATE_CALLER_SNAPSHOTS=1  what a caller hands the runner, the request runStep gets, the adapter's options (what moves)
// Review the diff: UPDATE_…=1 WORCA_HOME=$(mktemp -d) node --test test/harness-snapshot-*.test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _spawnTap } from '../../src/core/harness/run-step.mjs';

export const REPO = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
export const ARGV_DIR = join(REPO, 'test', 'fixtures', 'argv-snapshots');
export const OPTION_DIR = join(REPO, 'test', 'fixtures', 'option-snapshots');
export const updating = (kind = 'argv') => process.env[kind === 'caller' ? 'UPDATE_CALLER_SNAPSHOTS' : 'UPDATE_ARGV_SNAPSHOTS'] === '1';

/**
 * A scrubber: each [from, to] pair replaced, longest `from` first, then the per-run temp names the runner and the
 * adapters make (`worca-claude-…`, a copilot scratch `<pid>-<time>-<rand>`, a random port).
 * @param {Array<[string, string]>} subs
 */
export function scrubber(subs) {
  const list = [...subs, [homedir(), '<HOME>']].filter(([from]) => from).sort((a, b) => b[0].length - a[0].length);
  return (s) => {
    let out = list.reduce((acc, [from, to]) => acc.split(from).join(to), String(s));
    out = out.split(join(tmpdir(), 'worca-claude-')).join('<STAGE_DIR>-').replace(/<STAGE_DIR>-[A-Za-z0-9]+/g, '<STAGE_DIR>');
    out = out.replace(/:\/\/127\.0\.0\.1:\d+/g, '://127.0.0.1:<PORT>');
    out = out.replace(/\b\d+-[0-9a-z]{6,}-[0-9a-z]{6}\b/g, '<SCRATCH>');
    out = out.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/g, '<UUID>');
    // A path made relative to a temp folder climbs as many levels as that folder is deep, which differs per machine.
    out = out.replace(/(?:\.\.\/){2,}/g, '<UP>/');
    return out;
  };
}

/** The env the child got that this process does not have, or has with another value; values scrubbed. */
/** Env names a POSIX shell sets itself (a fake CLI is a shell script): their values say how the test was started. */
const SHELL_SET = new Set(['_', 'SHLVL', 'OLDPWD']);

export function envDelta(childEnv, scrub, { secrets = [], ignore = [] } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(childEnv || {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (process.env[k] === v || ignore.includes(k) || SHELL_SET.has(k)) continue;
    out[k] = secrets.includes(v) ? '<SECRET>' : v === String(process.pid) ? '<PID>' : k === 'WORCA_TEST_CONCURRENCY' ? '<N>' : scrub(v);
  }
  return out;
}

/** The env names this process has that the child did not get (a scrubbed spawn drops them): only those in `watch`. */
export function envDropped(childEnv, watch) {
  return watch.filter((k) => process.env[k] !== undefined && !(childEnv && Object.hasOwn(childEnv, k))).sort();
}

/**
 * Write or compare one fixture. Every leak (a temp folder of this run, this pid) fails the case before it is compared.
 * @param {string} file  absolute path of the fixture
 * @param {unknown} actual
 * @param {string[]} [leaks]
 */
export function assertFixture(file, actual, leaks = [], { kind = 'argv' } = {}) {
  const text = `${JSON.stringify(actual, null, 2)}\n`;
  for (const leak of leaks.filter(Boolean)) assert.equal(text.includes(leak), false, `${file}: un-normalised value leaked: ${leak}`);
  if (updating(kind)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, 'utf8');
    return;
  }
  const sw = kind === 'caller' ? 'UPDATE_CALLER_SNAPSHOTS' : 'UPDATE_ARGV_SNAPSHOTS';
  assert.ok(existsSync(file), `${file}: no snapshot yet; regenerate with ${sw}=1 (see test/helpers/spawn-snapshot.mjs)`);
  assert.equal(text, readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
    `${file}: ${kind === 'caller' ? 'what a caller hands the runner' : 'what the harness receives'} changed. If deliberate, review the diff and regenerate with ${sw}=1.`);
}

/**
 * An options object as plain data: functions, signals and live objects as markers, keys sorted, strings scrubbed.
 * `undefined` values are kept as "<undefined>" so a key that is present but unset is pinned too (the runner's
 * forwarding passes such keys on).
 */
export function plainOptions(o, scrub) {
  const seen = new WeakSet();
  const walk = (v, depth = 0) => {
    if (v === undefined) return '<undefined>';
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'string') return scrub(v);
    if (typeof v === 'function') return '<function>';
    if (typeof AbortSignal !== 'undefined' && v instanceof AbortSignal) return '<signal>';
    if (typeof v !== 'object') return String(v);
    if (seen.has(v)) return '<cycle>';
    seen.add(v);
    if (depth > 8) return '<deep>';
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return `<${proto?.constructor?.name || 'object'}>`;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [scrub(k), walk(v[k], depth + 1)]));
  };
  return walk(o);
}

/**
 * Listen to the runner while `fn` runs: every caller option set (what reaches runClaude), every step request (what
 * runStep gets) and every adapter option set (what the adapter's run gets), in order.
 * @returns {Promise<{result:unknown, error:unknown, caller:object[], requests:object[], adapter:Array<{engine:string, opts:object}>}>}
 */
export async function tapRunner(fn) {
  const caller = [];
  const requests = [];
  const adapter = [];
  const prev = _spawnTap.fn;
  _spawnTap.fn = (kind, a, b) => {
    if (kind === 'caller') caller.push(a);
    else if (kind === 'request') requests.push(a);
    else adapter.push({ engine: a, opts: b });
  };
  try {
    let result; let error = null;
    try { result = await fn(); } catch (err) { error = err; }
    return { result, error, caller, requests, adapter };
  } finally { _spawnTap.fn = prev; }
}
