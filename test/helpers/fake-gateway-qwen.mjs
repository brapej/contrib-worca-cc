// test/helpers/fake-gateway-qwen.mjs — a stand-in Qwen Code that does what the real one does with the env worca hands it
// on a gateway connection (engines/gateway-connect.mjs): `calls` chat calls to $OPENAI_BASE_URL/chat/completions with
// $OPENAI_API_KEY, then the last answer printed as a stream-json run. `calls: 0` prints `reply` and calls nothing. It
// answers --version and --help as the run-start CLI check reads them. POSIX only.
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shHelpPrelude } from './fake-cli-help.mjs';
import { qwenReplyLines } from './fake-gemini-family.mjs';
import { QWEN_CLI_FLAGS, QWEN_CHAT_ONLY_FLAGS, QWEN_MIN_VERSION } from '../../src/core/engines/cli-specs.mjs';

/** @returns {string} the fake's path */
export function fakeGatewayQwen(dir, { calls = 1, reply = 'PONG' } = {}) {
  const js = join(dir, 'qwen.cjs');
  const lines = (text) => qwenReplyLines(text).map((l) => JSON.stringify(l)).join('\n');
  writeFileSync(js, calls > 0
    ? `(async()=>{let t="";for(let i=0;i<${calls};i++){const r=await fetch(process.env.OPENAI_BASE_URL+"/chat/completions",{method:"POST",` +
      `headers:{"content-type":"application/json",authorization:"Bearer "+process.env.OPENAI_API_KEY},body:JSON.stringify({model:process.env.OPENAI_MODEL,messages:[{role:"user",content:"x"}]})});` +
      `const b=await r.json();t=(b.choices&&b.choices[0].message.content)||"";}` +
      `const L=${JSON.stringify(qwenReplyLines('@@'))}.map((l)=>JSON.stringify(l).split("@@").join(t));process.stdout.write(L.join("\\n")+"\\n");})();`
    : `process.stdout.write(${JSON.stringify(lines(reply) + '\n')});`);
  const bin = join(dir, 'qwen');
  writeFileSync(bin, `#!/bin/sh\n${shHelpPrelude(dir, { name: 'qwen', version: QWEN_MIN_VERSION, flags: [...QWEN_CLI_FLAGS, ...QWEN_CHAT_ONLY_FLAGS] })}cat > /dev/null\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)}\n`);
  chmodSync(bin, 0o755);
  return bin;
}
