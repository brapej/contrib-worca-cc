// test/helpers/fake-acp-agent.mjs — a stand-in `gemini --acp`: an ACP agent over stdin and stdout, scripted by a
// scenario, recording every message it receives (one JSON line each) and its argv and env. It answers --version and
// --help as the run-start CLI check reads them. POSIX only.
//   scenario = {
//     protocolVersion?: 1,               what it answers at initialize
//     sessionId?: 'sess-1',              what session/new returns
//     loadFails?: false,                 session/load answers an error (the session is gone)
//     steps?: [ {say:'text'} | {think:'text'} | {tool:{id, title, kind, rawInput}} | {usage:{input, output}} ],
//     stopReason?: 'end_turn',
//     crash?: false,                     exit 3 in the middle of session/prompt
//     exitClean?: false,                 exit 0 in the middle of session/prompt (no answer to it)
//     silent?: false,                    never answer initialize (a CLI without an ACP mode)
//     holdMs?: 0,                        wait before the stop (a session/cancel ends it at once as 'cancelled')
//   }
// A tool step asks session/request_permission with allow_once and reject_once options; on allow it reports the call
// completed, on reject (or a cancelled outcome) failed.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shHelpPrelude } from './fake-cli-help.mjs';
import { GEMINI_CLI_FLAGS, GEMINI_CHAT_ONLY_FLAGS, GEMINI_MIN_VERSION } from '../../src/core/engines/cli-specs.mjs';

const AGENT = String.raw`
const fs = require('fs');
const [scenarioFile, recordFile] = process.argv.slice(2);
const sc = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
const rec = (o) => fs.appendFileSync(recordFile, JSON.stringify(o) + '\n');
rec({ argv: process.argv.slice(5), env: process.env, cwd: process.cwd() });
let buf = '';
let nextId = 1000;
const waiting = new Map();
let cancel = null;
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const update = (sessionId, u) => out({ method: 'session/update', params: { sessionId, update: u } });
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); out({ id, method, params }); });
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); cancel = () => { clearTimeout(t); r('cancelled'); }; });
async function prompt(id, p) {
  const sid = p.sessionId;
  for (const s of sc.steps || []) {
    if (sc.crash && s.crashHere) { process.exit(3); }
    if (s.say) update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: s.say } });
    if (s.think) update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: s.think } });
    if (s.usage) update(sid, { sessionUpdate: 'usage', usage: s.usage });
    if (s.tool) {
      const t = s.tool;
      update(sid, { sessionUpdate: 'tool_call', toolCallId: t.id, title: t.title, kind: t.kind, status: 'pending', rawInput: t.rawInput || {} });
      const res = await ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: t.id, title: t.title, kind: t.kind, rawInput: t.rawInput || {} },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
      const ok = res && res.outcome && res.outcome.outcome === 'selected' && res.outcome.optionId === 'allow';
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: t.id, status: ok ? 'completed' : 'failed',
        content: [{ type: 'content', content: { type: 'text', text: ok ? 'tool ran' : 'denied' } }] });
    }
  }
  if (sc.crash) process.exit(3);
  if (sc.exitClean) process.exit(0);
  const held = sc.holdMs ? await sleep(sc.holdMs) : null;
  out({ id, result: { stopReason: held === 'cancelled' ? 'cancelled' : (sc.stopReason || 'end_turn') } });
}
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    rec(m);
    if (m.id !== undefined && !m.method) { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m.result); } continue; }
    if (m.method === 'initialize' && sc.silent) continue;
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: sc.protocolVersion ?? 1, agentCapabilities: { loadSession: true }, authMethods: [] } });
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: sc.sessionId || 'sess-1' } });
    else if (m.method === 'session/load') {
      if (sc.loadFails) out({ id: m.id, error: { code: -32002, message: 'session not found' } });
      else out({ id: m.id, result: null });
    } else if (m.method === 'session/prompt') prompt(m.id, m.params);
    else if (m.method === 'session/cancel') { if (cancel) cancel(); }
    else if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: 'no such method' } });
  }
});
process.stdin.on('end', () => process.exit(0));
`;

/** Make the fake in `dir`: `{ bin, records() }`; records() is every line it recorded (its start first). */
export function fakeAcpAgent(dir, scenario = {}) {
  const js = join(dir, 'acp-agent.cjs');
  const scenarioFile = join(dir, 'acp-scenario.json');
  const recordFile = join(dir, 'acp-record.jsonl');
  writeFileSync(js, AGENT);
  writeFileSync(scenarioFile, JSON.stringify(scenario));
  const bin = join(dir, 'gemini');
  writeFileSync(bin, `#!/bin/sh\n${shHelpPrelude(dir, { name: 'gemini', version: GEMINI_MIN_VERSION, flags: [...GEMINI_CLI_FLAGS, ...GEMINI_CHAT_ONLY_FLAGS, '--acp'] })}` +
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)} ${JSON.stringify(scenarioFile)} ${JSON.stringify(recordFile)} -- "$@"\n`);
  chmodSync(bin, 0o755);
  const records = () => (existsSync(recordFile) ? readFileSync(recordFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { bin, records };
}
