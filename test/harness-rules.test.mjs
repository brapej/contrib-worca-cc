// test/harness-rules.test.mjs — worca's own deny-rule form (src/core/harness/rules.mjs): every rule of every built-in
// guardrail set, the chat's and the night decider's, parses and renders back identical; shapes it does not know land in
// `other`, kept as written; the Claude-only parts (allow, ask) come back unchanged, in their key order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ruleFromClaude, rulesFromClaude, claudeRulesFrom, bashPrefix, mcpTarget, RULE_KINDS } from '../src/core/harness/rules.mjs';
import { listBuiltinGuardrailSets } from '../src/core/guardrail-store.mjs';
import { guardrailsToPermissionRules } from '../src/core/guardrails.mjs';
import { ASK_DENY_RULES } from '../src/core/ask/deny-rules.mjs';
import { NIGHT_DENY_RULES } from '../src/core/night/analysis.mjs';

test('every built-in guardrail set, the chat\'s and the night decider\'s rules parse and render back identical', () => {
  const sets = listBuiltinGuardrailSets().map((s) => guardrailsToPermissionRules(s.settings)).filter(Boolean);
  assert.ok(sets.length >= 2, 'the built-in sets with rules');
  for (const pr of [...sets, { deny: [...ASK_DENY_RULES], allow: ['Read(//tmp/x/**)'] }, { deny: [...NIGHT_DENY_RULES] }]) {
    const { rules, claude } = rulesFromClaude(pr);
    assert.equal(rules.length, pr.deny.length);
    for (const r of rules) assert.ok(RULE_KINDS.includes(r.deny), r.text);
    assert.deepEqual(claudeRulesFrom(rules, claude), pr);
    assert.deepEqual(Object.keys(claudeRulesFrom(rules, claude)), Object.keys(pr), 'the key order is kept');
  }
});

test('each kind: command prefixes, paths read or written, MCP servers and tools, the web; anything else is other', () => {
  assert.deepEqual(ruleFromClaude('Bash(git push:*)'), { deny: 'command', prefix: ['git', 'push'], origin: 'set', text: 'Bash(git push:*)' });
  assert.deepEqual(ruleFromClaude('Bash(npm run *)', 'project').prefix, ['npm', 'run']);
  assert.equal(ruleFromClaude('Bash(rm -rf $HOME)').deny, 'other', 'a variable is not a plain prefix');
  assert.deepEqual(ruleFromClaude('Read(~/.ssh/**)'), { deny: 'path', op: 'read', glob: '~/.ssh/**', origin: 'set', text: 'Read(~/.ssh/**)' });
  assert.equal(ruleFromClaude('Edit(/etc/**)').op, 'write');
  assert.deepEqual(ruleFromClaude('mcp__github'), { deny: 'mcp', server: 'github', origin: 'set', text: 'mcp__github' });
  assert.deepEqual(ruleFromClaude('mcp__github__delete_repo'), { deny: 'mcp', server: 'github', tool: 'delete_repo', origin: 'set', text: 'mcp__github__delete_repo' });
  assert.equal(ruleFromClaude('WebFetch').deny, 'web');
  assert.equal(ruleFromClaude('WebFetch(domain:example.com)').deny, 'web');
  assert.equal(ruleFromClaude('Skill').deny, 'other');
  assert.equal(ruleFromClaude('Agent(Explore)').deny, 'other');
  assert.deepEqual(bashPrefix('Bash(git push)'), ['git', 'push']);
  assert.equal(mcpTarget('mcp__s__a*'), null);
});

test('origin: a known rule keeps where it came from; the rest is the set\'s', () => {
  const { rules } = rulesFromClaude({ deny: ['Bash(curl:*)', 'Read(.env)'] }, { origins: { 'Read(.env)': 'project' } });
  assert.deepEqual(rules.map((r) => r.origin), ['set', 'project']);
});

test('the Claude-only rest: absent, empty, deny-less and odd shapes come back as given', () => {
  for (const pr of [undefined, {}, { deny: [] }, { allow: ['Bash(ls)'] }, { ask: ['Bash(rm:*)'], deny: ['Bash(curl:*)'], allow: [] }]) {
    const { rules, claude } = rulesFromClaude(pr);
    assert.deepEqual(claudeRulesFrom(rules, claude), pr);
  }
  const odd = rulesFromClaude('not an object');
  assert.equal(claudeRulesFrom(odd.rules, odd.claude), 'not an object');
});
