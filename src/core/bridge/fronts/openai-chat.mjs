// src/core/bridge/fronts/openai-chat.mjs — the gateway's OpenAI chat-completions front (the harness contract, step 9b):
// what a CLI that speaks POST /v1/chat/completions (Qwen Code, OpenCode, Goose, Copilot's BYOK `openai` type) sends,
// as the neutral form (bridge/neutral.mjs), and the neutral answer written back as a chat completion: one JSON body, or
// `data:` chunks ending in `data: [DONE]` when the request streams.
import { parseArgs, anthropicToolChoice } from '../neutral.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

/** An OpenAI message content (a string or parts) as neutral parts. */
function partsOf(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  const out = [];
  for (const p of Array.isArray(content) ? content : []) {
    if (p?.type === 'text' && str(p.text)) out.push({ type: 'text', text: p.text });
    else if (p?.type === 'image_url') {
      const m = /^data:([^;]+);base64,(.*)$/.exec(str(p.image_url?.url));
      if (m) out.push({ type: 'image', mediaType: m[1], data: m[2] });
    }
  }
  return out;
}

/** A chat-completions request as the neutral form. */
export function chatToNeutral(body) {
  const system = [];
  const messages = [];
  for (const m of Array.isArray(body?.messages) ? body.messages : []) {
    const role = m?.role;
    if (role === 'system' || role === 'developer') { for (const p of partsOf(m.content)) if (p.type === 'text') system.push({ text: p.text }); continue; }
    if (role === 'tool') {
      messages.push({ role: 'user', parts: [{ type: 'toolResult', id: str(m.tool_call_id), content: typeof m.content === 'string' ? m.content : partsOf(m.content) }] });
      continue;
    }
    if (role === 'assistant') {
      const parts = partsOf(m.content);
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        parts.push({ type: 'toolCall', id: str(c.id), name: str(c.function?.name), input: parseArgs(c.function?.arguments) });
      }
      messages.push({ role: 'assistant', parts });
      continue;
    }
    messages.push({ role: 'user', parts: partsOf(m.content) });
  }
  const tc = body?.tool_choice;
  return {
    model: str(body?.model),
    system,
    messages,
    tools: (Array.isArray(body?.tools) ? body.tools : []).filter((t) => t?.type === 'function' && t.function?.name)
      .map((t) => ({ name: t.function.name, description: str(t.function.description), schema: t.function.parameters || { type: 'object', properties: {} } })),
    toolChoice: anthropicToolChoice(typeof tc === 'string' ? tc : tc?.function?.name ? { name: tc.function.name } : null),
    maxOutputTokens: Number(body?.max_completion_tokens ?? body?.max_tokens) || undefined,
    temperature: Number.isFinite(body?.temperature) ? body.temperature : undefined,
    effort: str(body?.reasoning_effort) || undefined,
    stream: body?.stream === true,
  };
}

const FINISH = Object.freeze({ end: 'stop', length: 'length', toolUse: 'tool_calls', refusal: 'content_filter' });

/**
 * Writes neutral events as a chat completion. `out.write(text)` and `out.end()`; `out.json(status, obj)` for the
 * one-body answer. Returns `{ onEvent, onDone, onError }` for bridge/neutral.mjs neutralReply.
 */
export function chatRenderer({ stream, model, out, now = () => Math.floor(Date.now() / 1000) }) {
  let id = 'chatcmpl-worca';
  const created = now();
  let text = '';
  const calls = new Map();   // neutral index -> { n, id, name, args }
  let finish = 'stop';
  let usage = null;
  const chunk = (delta, extra = {}) => out.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: null, ...extra }] })}\n\n`);
  let started = false;
  const startOnce = () => { if (!started && stream) { started = true; chunk({ role: 'assistant', content: '' }); } };
  return {
    onEvent(e) {
      if (e.type === 'start') { if (e.id) id = `chatcmpl-${e.id}`; startOnce(); return; }
      startOnce();
      if (e.type === 'text' && e.text) { text += e.text; if (stream) chunk({ content: e.text }); }
      else if (e.type === 'toolCallStart') {
        const c = { n: calls.size, id: e.id, name: e.name, args: '' };
        calls.set(e.index, c);
        if (stream) chunk({ tool_calls: [{ index: c.n, id: c.id, type: 'function', function: { name: c.name, arguments: '' } }] });
      } else if (e.type === 'toolCallInput') {
        const c = calls.get(e.index);
        if (!c) return;
        c.args += e.json;
        if (stream && e.json) chunk({ tool_calls: [{ index: c.n, function: { arguments: e.json } }] });
      } else if (e.type === 'usage') usage = { prompt_tokens: e.input, completion_tokens: e.output, total_tokens: e.input + e.output };
      else if (e.type === 'stop') finish = FINISH[e.reason] || 'stop';
    },
    onDone() {
      if (stream) {
        out.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
        out.write('data: [DONE]\n\n');
        out.end();
        return;
      }
      const toolCalls = [...calls.values()].map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }));
      out.json(200, { id, object: 'chat.completion', created, model,
        choices: [{ index: 0, message: { role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }, finish_reason: finish }],
        ...(usage ? { usage } : {}) });
    },
    onError(status, body) {
      const message = str(body?.error?.message) || 'gateway error';
      if (stream && started) { out.write(`data: ${JSON.stringify({ error: { message, type: 'api_error' } })}\n\n`); out.end(); return; }
      out.json(status, { error: { message, type: 'api_error', code: status } });
    },
  };
}
