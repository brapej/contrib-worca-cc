// test/cli-support.test.mjs — the run-start CLI check (src/core/engines/cli-support.mjs): a CLI whose help lacks a flag
// worca sends, or older than the version an adapter was checked on, is refused with the version, the flags and the
// fix; a current one passes; one whose help cannot be read warns. One reading per binary file: a replaced file
// (`copilot update`) is read again.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliSupport, readCli, flagChoices, missingFlags, helpHasFlag, parseVersion, versionAtLeast, thenCliSupport, forgetCliReadings, _resetCliSupport } from '../src/core/engines/cli-support.mjs';
import { COPILOT_CLI, CODEX_CLI } from '../src/core/engines/cli-specs.mjs';
import { copilotPreflight, COPILOT_CLI_FLAGS } from '../src/core/engines/copilot.mjs';
import { helpText } from './helpers/fake-cli-help.mjs';

const POSIX = { skip: process.platform === 'win32' && 'POSIX shell stand-ins' };
const tmp = () => mkdtempSync(join(tmpdir(), 'worca-cli-support-'));
beforeEach(() => _resetCliSupport());

/** A stand-in CLI: `--version` prints `version`, the help command prints `help`; every call is counted in `calls`. */
function fakeCli(dir, { name = 'cli', version, help, helpExit = 0 }) {
  const bin = join(dir, name);
  const calls = join(dir, `${name}-calls`);
  writeFileSync(join(dir, `${name}-help.txt`), help);
  writeFileSync(bin, `#!/bin/sh\necho "$*" >> ${JSON.stringify(calls)}\n` +
    `if [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\n` +
    `cat ${JSON.stringify(join(dir, `${name}-help.txt`))}; exit ${helpExit}\n`);
  chmodSync(bin, 0o755);
  return { bin, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []) };
}

// What copilot 1.0.6 prints: no --session-id, no --usage-output-file.
const OLD_COPILOT_HELP = helpText(COPILOT_CLI_FLAGS.filter((f) => f !== '--session-id' && f !== '--usage-output-file'));

test('an old CLI is refused before a run, naming its version, the missing flags and the fix', POSIX, async () => {
  const { bin } = fakeCli(tmp(), { name: 'copilot', version: 'GitHub Copilot CLI 1.0.6.', help: OLD_COPILOT_HELP });
  const r = await cliSupport({ cli: COPILOT_CLI, bin, flags: COPILOT_CLI_FLAGS, minVersion: '1.0.92', update: 'copilot update' });
  assert.equal(r.refusal, 'GitHub Copilot CLI 1.0.6 has no --session-id, --usage-output-file. Update it to 1.0.92 or newer (copilot update).');
});

test('a CLI with every flag but older than the lowest checked version is refused too', POSIX, async () => {
  const { bin } = fakeCli(tmp(), { name: 'codex', version: 'codex-cli 0.140.2', help: helpText(['--json', '-m']) });
  const r = await cliSupport({ cli: CODEX_CLI, bin, flags: ['--json', '-m'], minVersion: '0.146', update: 'npm i -g @openai/codex', helpArgs: ['exec', '--help'] });
  assert.equal(r.refusal, 'Codex CLI 0.140.2 is older than 0.146, the oldest version worca supports. Update it to 0.146 or newer (npm i -g @openai/codex).');
});

test('a current CLI passes; the help of the command worca runs is the one read', POSIX, async () => {
  const fake = fakeCli(tmp(), { name: 'codex', version: 'codex-cli 0.162.0', help: helpText(['--json', '--sandbox', '-m', '-c']) });
  assert.deepEqual(await cliSupport({ cli: CODEX_CLI, bin: fake.bin, flags: ['--json', '--sandbox', '-m', '-c'], minVersion: '0.146', update: 'u', helpArgs: ['exec', '--help'] }), {});
  assert.deepEqual(fake.calls().sort(), ['--version', 'exec --help']);
});

test('a help text that names no flag at all warns: worca cannot tell, so it does not refuse', POSIX, async () => {
  const { bin } = fakeCli(tmp(), { version: '9.9.9', help: 'Something went wrong\n' });
  const r = await cliSupport({ cli: COPILOT_CLI, bin, flags: ['--json'], minVersion: '1.0', update: 'u' });
  assert.match(r.warning, /could not read which flags .* takes/);
  assert.equal(r.refusal, undefined);
});

test('a version it cannot read warns; a dev build is judged by its flags only', POSIX, async () => {
  const flags = ['--format'];
  const odd = fakeCli(tmp(), { version: 'nightly', help: helpText(flags) });
  assert.match((await cliSupport({ cli: COPILOT_CLI, bin: odd.bin, flags, minVersion: '1.0', update: 'u' })).warning, /could not tell which version/);
  const dev = fakeCli(tmp(), { version: '0.0.0-dev-202610130450', help: helpText(flags) });
  assert.deepEqual(await cliSupport({ cli: COPILOT_CLI, bin: dev.bin, flags, minVersion: '1.18.23', update: 'u' }), {});
});

test('a missing binary is refused with the install words', async () => {
  const r = await cliSupport({ cli: COPILOT_CLI, bin: join(tmp(), 'nope'), flags: [], update: 'u', install: 'install it here' });
  assert.match(r.refusal, /cannot run .*nope \(ENOENT\) — install it here/);
});

test('WORCA_SKIP_CLI_CHECK turns a refusal into a warning', POSIX, async () => {
  const { bin } = fakeCli(tmp(), { name: 'copilot', version: 'GitHub Copilot CLI 1.0.6.', help: OLD_COPILOT_HELP });
  const r = await cliSupport({ cli: COPILOT_CLI, bin, flags: COPILOT_CLI_FLAGS, minVersion: '1.0.92', update: 'copilot update', skip: true });
  assert.match(r.warning, /has no --session-id, --usage-output-file\. .*WORCA_SKIP_CLI_CHECK is set/);
});

test('one reading per binary file: a second check asks nothing, a replaced file is read again', POSIX, async () => {
  const dir = tmp();
  const o = { name: 'copilot', version: 'GitHub Copilot CLI 1.0.6.', help: OLD_COPILOT_HELP };
  const fake = fakeCli(dir, o);
  const check = () => cliSupport({ cli: COPILOT_CLI, bin: fake.bin, flags: COPILOT_CLI_FLAGS, minVersion: '1.0.92', update: 'copilot update' });
  assert.ok((await check()).refusal);
  assert.ok((await check()).refusal);
  assert.equal(fake.calls().length, 2, 'the second check reused the reading');
  // `copilot update`: the same path, a new file.
  fakeCli(dir, { ...o, version: 'GitHub Copilot CLI 1.0.100.', help: helpText(COPILOT_CLI_FLAGS) });
  assert.deepEqual(await check(), {});
});

test('copilotPreflight refuses the CLI the user has (1.0.6) and passes after an update', POSIX, async () => {
  const dir = tmp();
  const fake = fakeCli(dir, { name: 'copilot', version: 'GitHub Copilot CLI 1.0.6.', help: OLD_COPILOT_HELP });
  assert.equal((await copilotPreflight({ bin: fake.bin })).refusal,
    'GitHub Copilot CLI 1.0.6 has no --session-id, --usage-output-file. Update it to 1.0.92 or newer (copilot update).');
  fakeCli(dir, { name: 'copilot', version: 'GitHub Copilot CLI 1.0.100.', help: helpText(COPILOT_CLI_FLAGS) });
  assert.deepEqual(await copilotPreflight({ bin: fake.bin }), {});
});

test('help parsing: flag forms, choices over wrapped lines, versions', async () => {
  const help = [
    '  --allow-tool[=tools...]             Tools the CLI may use',
    '  -m, --model <model>                 Set the model',
    '  --reasoning-effort <level>          Set the reasoning effort level (choices:',
    '                                      "low", "medium", "high", "xhigh")',
    '  --resume[=sessionId]                Resume',
    '  --add-dir=<dir>                     Add a dir',
  ].join('\n');
  for (const f of ['--allow-tool', '-m', '--model', '--reasoning-effort', '--resume', '--add-dir']) assert.ok(helpHasFlag(help, f), f);
  assert.deepEqual(missingFlags(help, ['--model', '--mod', '--resume-x', '--session-id']), ['--mod', '--resume-x', '--session-id']);
  assert.deepEqual(flagChoices(help, '--reasoning-effort'), ['low', 'medium', 'high', 'xhigh']);
  assert.equal(flagChoices(help, '--model'), null);
  assert.equal(parseVersion('GitHub Copilot CLI 1.0.6.'), '1.0.6');
  assert.equal(parseVersion(' 1.54.0'), '1.54.0');
  assert.equal(parseVersion('codex-cli 0.146'), '0.146');
  assert.equal(parseVersion('nightly'), null);
  assert.ok(versionAtLeast('1.0.100', '1.0.92'));
  assert.ok(!versionAtLeast('1.0.6', '1.0.92'));
});

test('thenCliSupport: a first refusal stands and the CLI is not asked; warnings are joined', async () => {
  let asked = 0;
  const check = (r) => async () => { asked++; return r; };
  assert.deepEqual(await thenCliSupport({ refusal: 'signed out' }, check({})), { refusal: 'signed out' });
  assert.equal(asked, 0);
  assert.deepEqual(await thenCliSupport({}, check({ refusal: 'old' })), { refusal: 'old' });
  assert.deepEqual(await thenCliSupport({ warning: 'a' }, check({ warning: 'b' })), { warning: 'a; b' });
  assert.deepEqual(await thenCliSupport({}, check({})), {});
});

test('readCli: a reading whose help could not be read is kept for a minute, then asked again', POSIX, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const fake = fakeCli(tmp(), { version: '1.0.0', help: 'nothing here\n' });
  await readCli({ cli: COPILOT_CLI, bin: fake.bin });
  await readCli({ cli: COPILOT_CLI, bin: fake.bin });
  assert.equal(fake.calls().length, 2, 'kept');
  t.mock.timers.tick(61_000);
  await readCli({ cli: COPILOT_CLI, bin: fake.bin });
  assert.equal(fake.calls().length, 4, 'asked again');
});

for (const hung of ['--help', '--version']) {
  test(`readCli: a ${hung} that times out is waited for once, not on every check`, POSIX, async () => {
    const dir = tmp();
    const bin = join(dir, 'cli');
    const calls = join(dir, 'calls');
    writeFileSync(bin, `#!/bin/sh\necho "$1" >> ${JSON.stringify(calls)}\nif [ "$1" = "${hung}" ]; then exec sleep 30; fi\necho "1.0.0 --model"\n`);
    chmodSync(bin, 0o755);
    const first = await readCli({ cli: COPILOT_CLI, bin, timeoutMs: 1500 });
    assert.equal(await readCli({ cli: COPILOT_CLI, bin, timeoutMs: 1500 }), first, 'the same reading');
    assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').sort(), ['--help', '--version']);
  });
}

test('readCli: a help that failed once is read again after a minute, and a person\'s Check again reads at once', POSIX, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const dir = tmp();
  const fake = fakeCli(dir, { version: 'cli 1.0.0', help: 'error: service busy, retry with --standalone\n', helpExit: 1 });
  assert.match((await readCli({ cli: COPILOT_CLI, bin: fake.bin })).help, /service busy/);
  writeFileSync(join(dir, 'cli-help.txt'), helpText(['--model', '--json']));
  assert.match((await readCli({ cli: COPILOT_CLI, bin: fake.bin })).help, /service busy/, 'within the minute: the same reading');
  t.mock.timers.tick(61_000);
  assert.match((await readCli({ cli: COPILOT_CLI, bin: fake.bin })).help, /--json/, 'after the minute: what the CLI says now');
  writeFileSync(join(dir, 'cli-help.txt'), helpText(['--model']));
  forgetCliReadings();
  assert.ok(!/--json/.test((await readCli({ cli: COPILOT_CLI, bin: fake.bin })).help), 'Check again');
});

test('readCli: a launcher whose inner file was updated is read again after a minute', POSIX, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const dir = tmp();
  const inner = join(dir, 'inner');
  writeFileSync(inner, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex-cli 0.145.9"; else echo "--json"; fi\n', { mode: 0o755 });
  const bin = join(dir, 'launcher');
  writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(inner)} "$@"\n`, { mode: 0o755 });
  assert.equal((await readCli({ cli: CODEX_CLI, bin })).version, '0.145.9');
  writeFileSync(inner, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex-cli 0.162.0"; else echo "--json"; fi\n', { mode: 0o755 });
  t.mock.timers.tick(61_000);
  assert.equal((await readCli({ cli: CODEX_CLI, bin })).version, '0.162.0');
});

test('parseVersion: a wrapper\'s own two-part number before the version is not the version', () => {
  assert.equal(parseVersion('wrapper 0.1\ncodex-cli 0.162.0'), '0.162.0');
  assert.equal(parseVersion('wrapper 0.1\nGitHub Copilot CLI 1.0.119.'), '1.0.119');
  assert.equal(parseVersion('cursor-agent 2026.09.01'), '2026.09.01');
  assert.equal(parseVersion('tool 1.5'), '1.5');
});

test('a CLI at a supported version that lacks a flag is not told to update: the help may only print it another way', POSIX, async () => {
  const { bin } = fakeCli(tmp(), { name: 'codex', version: 'codex-cli 0.162.0', help: helpText(['--json']) });
  const r = await cliSupport({ cli: CODEX_CLI, bin, flags: ['--json', '--add-dir'], minVersion: '0.146', update: 'npm i -g @openai/codex', helpArgs: ['exec', '--help'] });
  assert.match(r.refusal, /^Codex CLI 0\.162\.0 does not list --add-dir in its help/);
  assert.match(r.refusal, /WORCA_SKIP_CLI_CHECK=1/);
  assert.ok(!/Update it/.test(r.refusal));
});
