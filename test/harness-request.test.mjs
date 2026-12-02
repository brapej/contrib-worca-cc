// test/harness-request.test.mjs — the step request (src/core/harness/request.mjs): every field listed with what a
// harness that cannot hold it does; an unknown field throws; requests are frozen per section and changed by copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REQUEST_FIELDS, makeRequest, withRequest, requestFieldNames, harnessOf } from '../src/core/harness/request.mjs';

test('every field says its type and what happens when a harness cannot hold it', () => {
  for (const name of requestFieldNames()) {
    const [s, f] = name.split('.');
    const def = f ? REQUEST_FIELDS[s][f] : REQUEST_FIELDS[s];
    assert.equal(typeof def.type, 'string', name);
    assert.ok(['refuse', 'needsConsent', 'drop'].includes(def.cannotHold), name);
    assert.ok(def.doc, name);
  }
});

test('an unknown section or field throws; undefined fields are left out; another harness\'s extras are kept apart', () => {
  assert.throws(() => makeRequest({ nope: 1 }), /unknown request field "nope"/);
  assert.throws(() => makeRequest({ task: { prompt: 'x', nope: 1 } }), /unknown request field "task.nope"/);
  const r = makeRequest({ harness: 'codex', task: { prompt: 'p', instructions: undefined }, extras: { opencode: { serverAliasSeed: 's' } } });
  assert.deepEqual(r, { harness: 'codex', task: { prompt: 'p' }, extras: { opencode: { serverAliasSeed: 's' } } });
  assert.equal(harnessOf(r), 'codex');
  assert.equal(harnessOf(makeRequest({})), 'claude');
});

test('frozen per section; live objects stay live; withRequest makes a changed copy', () => {
  const signal = new AbortController().signal;
  const onEvent = () => {};
  const r = makeRequest({ task: { prompt: 'p' }, control: { signal }, observe: { onEvent } });
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.task));
  assert.equal(r.control.signal, signal);
  assert.equal(Object.isFrozen(signal), false);
  const next = withRequest(r, { task: { instructions: 'S' }, observe: { onEvent: undefined }, extras: { claude: { permissionMode: 'dontAsk' } } });
  assert.deepEqual(next.task, { prompt: 'p', instructions: 'S' });
  assert.equal(next.observe, undefined, 'a field set to undefined goes');
  assert.equal(next.extras.claude.permissionMode, 'dontAsk');
  assert.deepEqual(r.task, { prompt: 'p' }, 'the original is unchanged');
});
