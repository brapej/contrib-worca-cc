// test/helpers/fake-cli-help.mjs — what a stand-in CLI prints for `--version` and for the help of the command worca
// runs, so the run-start CLI check (src/core/engines/cli-support.mjs) passes on it. Each fake answers these before it
// records anything, so a check never shows up as a spawn in a test's records.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A help text that names every flag, one per line, the way a CLI's --help lists them. */
export function helpText(flags, { usage = 'Usage: cli [options]' } = {}) {
  return `${usage}\n\nOptions:\n${flags.map((f) => `  ${f} <value>    a flag worca sends`).join('\n')}\n  -h, --help    display help\n`;
}

/**
 * A POSIX shell prelude for a fake: `--version` prints `version`; `--help` as the first or second word (after the
 * command worca runs, `exec`, `run`) prints a help text with `flags`. Both exit 0 at once.
 * @param {string} dir  where the help text is written
 * @param {{version:string, flags:string[], name?:string}} o
 */
export function shHelpPrelude(dir, { version, flags, name = 'cli' }) {
  const file = join(dir, `${name}-help.txt`);
  writeFileSync(file, helpText(flags, { usage: `Usage: ${name} [options]` }));
  return `if [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\n` +
    `if [ "$1" = "--help" ] || [ "$2" = "--help" ]; then cat ${JSON.stringify(file)}; exit 0; fi\n`;
}
