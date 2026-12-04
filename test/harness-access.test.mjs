// test/harness-access.test.mjs — neutral access (src/core/harness/access.mjs) from the two older dialects: the
// lockdown and sandbox of the other harnesses, and Claude Code's tool lists; and back, exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessFromLegacy, grantFromClaude, mayWrite } from '../src/core/harness/access.mjs';
import { legacyFromAccess } from './helpers/legacy-request.mjs';

test('precedence: a lockdown is locked, else a read-only sandbox is read, else write', () => {
  assert.equal(accessFromLegacy({ askLockdown: true, sandbox: 'read-only' }).level, 'locked');
  assert.equal(accessFromLegacy({ sandbox: 'read-only', allowedTools: ['Read', 'Edit', 'Bash'] }).level, 'read');
  assert.equal(accessFromLegacy({ allowedTools: ['Read', 'Edit', 'Bash'] }).level, 'write');
  assert.equal(accessFromLegacy({}).level, 'write');
  assert.equal(mayWrite(accessFromLegacy({ sandbox: 'read-only' })), false);
});

test('the switches read Claude Code\'s lists: shell, search, web, sub-agents, skills', () => {
  const a = accessFromLegacy({ allowedTools: ['Read', 'Grep', 'Bash(git:*)', 'Task'], tools: ['Read', 'Grep', 'Bash', 'Task'] });
  assert.deepEqual([a.shell, a.search, a.web, a.subagents, a.skills], [true, true, false, true, false]);
  assert.equal(accessFromLegacy({}).shell, undefined, 'no list: nothing said');
});

test('back to the older options, exactly, for every combination callers use', () => {
  const cases = [
    {}, { sandbox: 'read-only' }, { askLockdown: true, sandbox: 'read-only' }, { askLockdown: true },
    { sandbox: 'workspace-write' }, { askLockdown: false }, { mcpConfigPath: '/m.json', mcpServerGrants: ['mcp__worca', 'mcp__gh__issues'], strictMcpConfig: true },
  ];
  for (const c of cases) assert.deepEqual(legacyFromAccess(accessFromLegacy(c)), c, JSON.stringify(c));
});

test('an MCP grant names its server and tool, and keeps its text', () => {
  assert.deepEqual(grantFromClaude('mcp__worca'), { server: 'worca', text: 'mcp__worca' });
  assert.deepEqual(grantFromClaude('mcp__gh__list_issues'), { server: 'gh', tool: 'list_issues', text: 'mcp__gh__list_issues' });
  assert.deepEqual(grantFromClaude('odd'), { text: 'odd' });
});
