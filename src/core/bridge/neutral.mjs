// src/core/bridge/neutral.mjs — the gateway's neutral inner form (the harness contract C4, plans/harness-contract-
// design.md). Every front (the API a harness CLI speaks) converts its request into it, and every answer comes back as
// its stream events, which the front writes in its own API's shape.
//   request: { model, system: [{text}], messages: [{ role: 'user'|'assistant', parts }], tools: [{name, description,
//              schema}], toolChoice, maxOutputTokens, temperature, effort, stream, provider }
//   part:    {type:'text', text} | {type:'image', mediaType, data} | {type:'thinking', text, signature}
//            | {type:'toolCall', id, name, input} | {type:'toolResult', id, content, isError}
//   events:  start {id, model} | text {index, text} | thinking {index, text} | toolCallStart {index, id, name}
//            | toolCallInput {index, json} | toolCallEnd {index} | usage {input, output} | stop {reason} | error {message, status}
// Every part may carry `provider: {...}`, passed through untouched. The gateway's core (upstream.mjs handleMessages and
// the upstream writers in translate/) speaks Anthropic Messages, which this form maps onto one to one: a front reaches
// any provider by way of toAnthropicRequest, and reads the answer back with AnthropicReader.
import { StringDecoder } from 'node:string_decoder';

/** The stop reasons, as the neutral form names them (from Anthropic's). */
export const STOP_REASONS = Object.freeze({ end_turn: 'end', stop_sequence: 'end', max_tokens: 'length', tool_use: 'toolUse', refusal: 'refusal', pause_turn: 'end' });

const str = (v) => (typeof v === 'string' ? v : '');

/** A neutral request as the Anthropic Messages body the gateway's core takes. Lossless for what both carry. */
export function toAnthropicRequest(n) {
  const content = (parts) => parts.map((p) => {
    if (p.type === 'text') return { type: 'text', text: p.text };
    if (p.type === 'image') return { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } };
    if (p.type === 'thinking') return { type: 'thinking', thinking: p.text, ...(p.signature ? { signature: p.signature } : {}) };
    if (p.type === 'toolCall') return { type: 'tool_use', id: p.id, name: p.name, input: p.input ?? {} };
    if (p.type === 'toolResult') {
      return { type: 'tool_result', tool_use_id: p.id, content: typeof p.content === 'string' ? p.content : content(p.content || []), ...(p.isError ? { is_error: true } : {}) };
    }
    return null;
  }).filter(Boolean);
  // Anthropic keeps one role per turn, alternating: consecutive turns of one role are joined.
  const messages = [];
  for (const m of n.messages || []) {
    const parts = content(m.parts || []);
    if (!parts.length) continue;
    const last = messages[messages.length - 1];
    if (last && last.role === m.role) last.content.push(...parts);
    else messages.push({ role: m.role, content: parts });
  }
  const body = {
    model: n.model,
    max_tokens: Number.isFinite(n.maxOutputTokens) && n.maxOutputTokens > 0 ? n.maxOutputTokens : 8192,
    messages,
    ...((n.system || []).length ? { system: n.system.map((s) => ({ type: 'text', text: s.text })) } : {}),
    ...((n.tools || []).length ? { tools: n.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), input_schema: t.schema || { type: 'object', properties: {} } })) } : {}),
    ...(n.toolChoice ? { tool_choice: n.toolChoice } : {}),
    ...(Number.isFinite(n.temperature) ? { temperature: n.temperature } : {}),
    ...(n.effort ? { output_config: { effort: n.effort } } : {}),
    ...(n.stream ? { stream: true } : {}),
  };
  return body;
}

/** The neutral tool choice from a front's: 'auto' | 'none' | 'any' | {name}. As Anthropic's. */
export function anthropicToolChoice(choice) {
  if (!choice) return null;
  if (choice === 'auto') return { type: 'auto' };
  if (choice === 'none') return { type: 'none' };
  if (choice === 'any' || choice === 'required') return { type: 'any' };
  if (typeof choice === 'object' && choice.name) return { type: 'tool', name: choice.name };
  return null;
}

/**
 * Reads the gateway core's Anthropic answer — a server-sent event stream fed in chunks, or one JSON message — as
 * neutral events, handed to `emit` as they complete.
 */
export class AnthropicReader {
  constructor(emit) {
    this.emit = emit;
    this.buf = '';
    this.decoder = new StringDecoder('utf8');   // a character split over two network chunks is held until its last byte
    this.blocks = new Map();   // index -> { type }
    this.usage = { input: 0, output: 0 };
  }

  /** One chunk of the event stream. */
  push(chunk) {
    this.buf += typeof chunk === 'string' ? chunk : this.decoder.write(Buffer.from(chunk));
    let at;
    while ((at = this.buf.indexOf('\n\n')) >= 0) {
      const frame = this.buf.slice(0, at);
      this.buf = this.buf.slice(at + 2);
      const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
      if (!data) continue;
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      this.event(ev);
    }
  }

  /** One Anthropic stream event. */
  event(ev) {
    switch (ev?.type) {
      case 'message_start': {
        const m = ev.message || {};
        this.usage.input = Number(m.usage?.input_tokens) || 0;
        this.emit({ type: 'start', id: str(m.id), model: str(m.model) });
        break;
      }
      case 'content_block_start': {
        const b = ev.content_block || {};
        this.blocks.set(ev.index, { type: b.type });
        if (b.type === 'tool_use') this.emit({ type: 'toolCallStart', index: ev.index, id: str(b.id), name: str(b.name) });
        else if (b.type === 'text' && b.text) this.emit({ type: 'text', index: ev.index, text: b.text });
        break;
      }
      case 'content_block_delta': {
        const d = ev.delta || {};
        if (d.type === 'text_delta') this.emit({ type: 'text', index: ev.index, text: str(d.text) });
        else if (d.type === 'thinking_delta') this.emit({ type: 'thinking', index: ev.index, text: str(d.thinking) });
        else if (d.type === 'signature_delta') this.emit({ type: 'thinking', index: ev.index, text: '', signature: str(d.signature) });
        else if (d.type === 'input_json_delta') this.emit({ type: 'toolCallInput', index: ev.index, json: str(d.partial_json) });
        break;
      }
      case 'content_block_stop': {
        if (this.blocks.get(ev.index)?.type === 'tool_use') this.emit({ type: 'toolCallEnd', index: ev.index });
        break;
      }
      case 'message_delta': {
        if (ev.usage) this.usage.output = Number(ev.usage.output_tokens) || this.usage.output;
        if (ev.usage && Number.isFinite(Number(ev.usage.input_tokens)) && ev.usage.input_tokens) this.usage.input = Number(ev.usage.input_tokens);
        this.emit({ type: 'usage', input: this.usage.input, output: this.usage.output });
        if (ev.delta?.stop_reason) this.emit({ type: 'stop', reason: STOP_REASONS[ev.delta.stop_reason] || 'end' });
        break;
      }
      case 'error': this.emit({ type: 'error', message: str(ev.error?.message) || 'upstream error', status: 502 }); break;
      default: break;
    }
  }

  /** One whole Anthropic message (a non-streamed answer), as the same events. */
  message(m) {
    this.emit({ type: 'start', id: str(m.id), model: str(m.model) });
    (m.content || []).forEach((b, index) => {
      if (b.type === 'text') this.emit({ type: 'text', index, text: str(b.text) });
      else if (b.type === 'thinking') this.emit({ type: 'thinking', index, text: str(b.thinking), ...(b.signature ? { signature: b.signature } : {}) });
      else if (b.type === 'tool_use') {
        this.emit({ type: 'toolCallStart', index, id: str(b.id), name: str(b.name) });
        this.emit({ type: 'toolCallInput', index, json: JSON.stringify(b.input ?? {}) });
        this.emit({ type: 'toolCallEnd', index });
      }
    });
    this.emit({ type: 'usage', input: Number(m.usage?.input_tokens) || 0, output: Number(m.usage?.output_tokens) || 0 });
    this.emit({ type: 'stop', reason: STOP_REASONS[m.stop_reason] || 'end' });
  }
}

/**
 * A reply that runs the gateway core's answer through an AnthropicReader: the `reply` handleMessages writes to,
 * handing neutral events to `onEvent`, and a core error (a JSON error body) to `onError(status, body)`.
 */
export function neutralReply({ onEvent, onError, onDone }) {
  let failed = false;
  // What was written while the reader made no event: an upstream passed through as is may write one JSON body.
  let streamed = false;
  let kept = [];
  // An error event mid-stream ends the answer as an error: nothing after it, and no done.
  const reader = new AnthropicReader((e) => {
    streamed = true;
    if (failed) return;
    if (e.type === 'error') { failed = true; onError(e.status || 502, { error: { message: e.message } }); return; }
    onEvent(e);
  });
  let status = 200;
  const whole = (obj) => {
    if (obj && obj.type === 'message') { reader.message(obj); onDone?.(); }
    else onError(502, { error: { message: 'unexpected answer from the gateway core' } });
  };
  return {
    status: (code) => { status = code; },
    write: (chunk) => {
      if (status >= 400) return;
      if (!streamed) kept.push(Buffer.from(chunk));
      reader.push(chunk);
      if (streamed) kept = [];
    },
    end: () => {
      if (failed) return;
      if (streamed || !kept.length) { onDone?.(); return; }
      let obj = null;
      try { obj = JSON.parse(Buffer.concat(kept).toString('utf8')); } catch { /* not a JSON body */ }
      whole(obj);
    },
    json: (code, obj) => { if (code >= 400) onError(code, obj); else whole(obj); },
  };
}

/** A tool call's arguments as one JSON object, whatever the input stream held. */
export function parseArgs(json) {
  try { const v = JSON.parse(json || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
