// src/core/bridge/fronts/openai-responses.mjs — the gateway's OpenAI Responses front (the harness contract, step 9c):
// what a CLI that speaks POST /v1/responses (Codex, Copilot's BYOK `responses` wire) sends, as the neutral form
// (bridge/neutral.mjs), and the neutral answer written back as a Responses object, or its server-sent events when the
// request streams (response.created … response.completed).
import { parseArgs, anthropicToolChoice } from '../neutral.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

/** A Responses content list (or string) as neutral parts. */
function partsOf(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  const out = [];
  for (const p of Array.isArray(content) ? content : []) {
    if ((p?.type === 'input_text' || p?.type === 'output_text' || p?.type === 'text') && str(p.text)) out.push({ type: 'text', text: p.text });
    else if (p?.type === 'input_image') {
      const m = /^data:([^;]+);base64,(.*)$/.exec(str(p.image_url));
      if (m) out.push({ type: 'image', mediaType: m[1], data: m[2] });
    }
  }
  return out;
}

/** A Responses request as the neutral form. */
export function responsesToNeutral(body) {
  const system = str(body?.instructions) ? [{ text: body.instructions }] : [];
  const messages = [];
  const input = typeof body?.input === 'string' ? [{ type: 'message', role: 'user', content: body.input }] : (Array.isArray(body?.input) ? body.input : []);
  for (const item of input) {
    const type = item?.type || (item?.role ? 'message' : '');
    if (type === 'message') {
      if (item.role === 'system' || item.role === 'developer') { for (const p of partsOf(item.content)) if (p.type === 'text') system.push({ text: p.text }); continue; }
      messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', parts: partsOf(item.content) });
    } else if (type === 'function_call') {
      messages.push({ role: 'assistant', parts: [{ type: 'toolCall', id: str(item.call_id), name: str(item.name), input: parseArgs(item.arguments) }] });
    } else if (type === 'function_call_output') {
      messages.push({ role: 'user', parts: [{ type: 'toolResult', id: str(item.call_id), content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '') }] });
    } else if (type === 'reasoning') {
      const text = (item.summary || []).map((s) => str(s.text)).join('');
      if (text || item.encrypted_content) messages.push({ role: 'assistant', parts: [{ type: 'thinking', text, ...(item.encrypted_content ? { provider: { encrypted: item.encrypted_content } } : {}) }] });
    }
  }
  const tc = body?.tool_choice;
  return {
    model: str(body?.model),
    system,
    messages,
    tools: (Array.isArray(body?.tools) ? body.tools : []).filter((t) => t?.type === 'function' && t.name)
      .map((t) => ({ name: t.name, description: str(t.description), schema: t.parameters || { type: 'object', properties: {} } })),
    toolChoice: anthropicToolChoice(typeof tc === 'string' ? tc : tc?.name ? { name: tc.name } : null),
    maxOutputTokens: Number(body?.max_output_tokens) || undefined,
    temperature: Number.isFinite(body?.temperature) ? body.temperature : undefined,
    effort: str(body?.reasoning?.effort) || undefined,
    stream: body?.stream === true,
  };
}

const STATUS = Object.freeze({ end: 'completed', toolUse: 'completed', length: 'incomplete', refusal: 'incomplete' });

/** Writes neutral events as a Responses answer. Returns `{ onEvent, onDone, onError }` for neutralReply. */
export function responsesRenderer({ stream, model, out, now = () => Math.floor(Date.now() / 1000) }) {
  let id = 'resp_worca';
  const createdAt = now();
  let seq = 0;
  const items = [];             // finished output items, in order
  let message = null;           // the open message item: { id, text, n }
  const calls = new Map();      // neutral index -> { item, n }
  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  let reason = 'end';
  const send = (type, data) => { if (stream) out.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`); };
  const resp = (status) => ({ id, object: 'response', created_at: createdAt, status, model, output: items, usage });
  let started = false;
  const startOnce = () => { if (!started) { started = true; send('response.created', { response: resp('in_progress') }); } };
  const closeMessage = () => {
    if (!message) return;
    const item = { id: message.id, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: message.text, annotations: [] }] };
    send('response.output_text.done', { item_id: message.id, output_index: message.n, content_index: 0, text: message.text });
    send('response.output_item.done', { output_index: message.n, item });
    items[message.n] = item;
    message = null;
  };
  return {
    onEvent(e) {
      if (e.type === 'start') { if (e.id) id = `resp_${e.id}`; startOnce(); return; }
      startOnce();
      if (e.type === 'text' && e.text) {
        if (!message) {
          message = { id: `msg_${items.length}`, text: '', n: items.length };
          items.push(null);
          send('response.output_item.added', { output_index: message.n, item: { id: message.id, type: 'message', role: 'assistant', status: 'in_progress', content: [] } });
          send('response.content_part.added', { item_id: message.id, output_index: message.n, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
        }
        message.text += e.text;
        send('response.output_text.delta', { item_id: message.id, output_index: message.n, content_index: 0, delta: e.text });
      } else if (e.type === 'toolCallStart') {
        closeMessage();
        const item = { id: `fc_${e.id}`, type: 'function_call', status: 'in_progress', call_id: e.id, name: e.name, arguments: '' };
        const n = items.length;
        items.push(null);
        calls.set(e.index, { item, n });
        send('response.output_item.added', { output_index: n, item: { ...item } });
      } else if (e.type === 'toolCallInput') {
        const c = calls.get(e.index);
        if (!c) return;
        c.item.arguments += e.json;
        if (e.json) send('response.function_call_arguments.delta', { item_id: c.item.id, output_index: c.n, delta: e.json });
      } else if (e.type === 'toolCallEnd') {
        const c = calls.get(e.index);
        if (!c) return;
        c.item.status = 'completed';
        if (!c.item.arguments) c.item.arguments = '{}';
        send('response.function_call_arguments.done', { item_id: c.item.id, output_index: c.n, arguments: c.item.arguments });
        send('response.output_item.done', { output_index: c.n, item: { ...c.item } });
        items[c.n] = { ...c.item };
      } else if (e.type === 'usage') usage = { input_tokens: e.input, output_tokens: e.output, total_tokens: e.input + e.output };
      else if (e.type === 'stop') reason = e.reason;
    },
    onDone() {
      closeMessage();
      const final = resp(STATUS[reason] || 'completed');
      final.output = items.filter(Boolean);
      if (reason === 'length') final.incomplete_details = { reason: 'max_output_tokens' };
      if (stream) { send(final.status === 'completed' ? 'response.completed' : 'response.incomplete', { response: final }); out.end(); return; }
      out.json(200, final);
    },
    onError(status, body) {
      const message = str(body?.error?.message) || 'gateway error';
      if (stream && started) { send('response.failed', { response: { ...resp('failed'), error: { code: 'server_error', message } } }); out.end(); return; }
      out.json(status, { error: { message, type: 'server_error', code: String(status) } });
    },
  };
}
