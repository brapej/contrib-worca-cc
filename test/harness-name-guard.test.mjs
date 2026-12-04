// test/harness-name-guard.test.mjs — harness names compared outside the harness's own code. A comparison like
// `engine === 'codex'` outside src/core/engines/ and src/shared/harness/ is a fact about a harness kept in the wrong
// place: it belongs in the harness's facts (src/shared/harness/facts) or its adapter. Each file that still compares a
// name is listed in test/harness-name-offenders.json as {count, why}: how many comparisons, and why they stay (null
// until its step writes the reason). The list may only shrink. A file over its count fails; a file under it fails too,
// until the count is lowered (UPDATE_HARNESS_NAME_OFFENDERS=1 lowers every count that went down, keeps each why and adds
// nothing).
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

/** The list as written: one entry per line, so a diff shows the file whose count or reason changed. */
export function listText(list) {
  const lines = Object.entries(list).map(([f, e]) => ` ${JSON.stringify(f)}: ${JSON.stringify({ count: e.count, why: e.why ?? null })}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

test('every list entry is {count, why}: a positive count and a reason or null', () => {
  const recorded = JSON.parse(readFileSync(LIST, 'utf8'));
  for (const [f, e] of Object.entries(recorded)) {
    assert.deepEqual(Object.keys(e), ['count', 'why'], f);
    assert.ok(Number.isInteger(e.count) && e.count > 0, `${f}: count`);
    assert.ok(e.why === null || (typeof e.why === 'string' && e.why.trim().length > 0), `${f}: why`);
  }
  assert.equal(readFileSync(LIST, 'utf8'), listText(recorded), 'the list is written one entry per line (listText)');
});

test('no new harness-name comparison outside the harness code; the list only shrinks', () => {
  const recorded = JSON.parse(readFileSync(LIST, 'utf8'));
  const actual = harnessNameCounts();
  if (process.env.UPDATE_HARNESS_NAME_OFFENDERS === '1') {
    const lowered = Object.fromEntries(Object.entries(recorded).filter(([f]) => actual[f])
      .map(([f, e]) => [f, { count: Math.min(e.count, actual[f]), why: e.why ?? null }]));
    writeFileSync(LIST, listText(lowered));
    return;
  }
  const allowed = (f) => recorded[f]?.count || 0;
  const over = Object.entries(actual).filter(([f, n]) => n > allowed(f)).map(([f, n]) => `${f}: ${n} (allowed ${allowed(f)})`);
  assert.deepEqual(over, [], 'compare a harness fact (src/shared/harness), not its name');
  const under = Object.entries(recorded).filter(([f, e]) => (actual[f] || 0) < e.count).map(([f, e]) => `${f}: ${actual[f] || 0} (listed ${e.count})`);
  assert.deepEqual(under, [], 'lower these counts: UPDATE_HARNESS_NAME_OFFENDERS=1 node --test test/harness-name-guard.test.mjs');
});
