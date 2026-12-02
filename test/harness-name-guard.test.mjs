// test/harness-name-guard.test.mjs — harness names compared outside the harness's own code. A comparison like
// `engine === 'codex'` outside src/core/engines/ and src/shared/harness/ is a fact about a harness kept in the wrong
// place: it belongs in the harness's facts (src/shared/harness/facts) or its adapter. Today's counts per file are in
// test/harness-name-offenders.json; the list may only shrink. A file over its count fails; a file under it fails too,
// until the count is lowered (UPDATE_HARNESS_NAME_OFFENDERS=1 lowers every count that went down and adds nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const LIST = join(ROOT, 'test', 'harness-name-offenders.json');
const NAMES = 'claude|codex|copilot|cursor|gemini|goose|opencode|qwen';
const COMPARE = new RegExp(`(?:[!=]==?\\s*['"](?:${NAMES})['"])|(?:['"](?:${NAMES})['"]\\s*[!=]==?)|(?:case\\s+['"](?:${NAMES})['"]\\s*:)`, 'g');
const ALLOWED = ['src/core/engines/', 'src/shared/harness/'];

function sources(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'vendor' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(mjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Comparisons per file, outside the allowed folders. */
export function harnessNameCounts(root = ROOT) {
  const counts = {};
  for (const file of [...sources(join(root, 'src')), ...sources(join(root, 'ui'))]) {
    const rel = relative(root, file).split('\\').join('/');
    if (ALLOWED.some((a) => rel.startsWith(a))) continue;
    const n = (readFileSync(file, 'utf8').match(COMPARE) || []).length;
    if (n) counts[rel] = n;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

test('no new harness-name comparison outside the harness code; the list only shrinks', () => {
  const recorded = JSON.parse(readFileSync(LIST, 'utf8'));
  const actual = harnessNameCounts();
  if (process.env.UPDATE_HARNESS_NAME_OFFENDERS === '1') {
    const lowered = Object.fromEntries(Object.entries(recorded).filter(([f]) => actual[f]).map(([f, n]) => [f, Math.min(n, actual[f])]));
    writeFileSync(LIST, `${JSON.stringify(lowered, null, 1)}\n`);
    return;
  }
  const over = Object.entries(actual).filter(([f, n]) => n > (recorded[f] || 0)).map(([f, n]) => `${f}: ${n} (allowed ${recorded[f] || 0})`);
  assert.deepEqual(over, [], 'compare a harness fact (src/shared/harness), not its name');
  const under = Object.entries(recorded).filter(([f, n]) => (actual[f] || 0) < n).map(([f, n]) => `${f}: ${actual[f] || 0} (listed ${n})`);
  assert.deepEqual(under, [], 'lower these counts: UPDATE_HARNESS_NAME_OFFENDERS=1 node --test test/harness-name-guard.test.mjs');
});
