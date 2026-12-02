// src/core/bridge/fronts/gemini.mjs — the gateway's Gemini front (the harness contract, step 9e): what Gemini CLI sends
// to models/<m>:generateContent, :streamGenerateContent and :countTokens, as the neutral form (bridge/neutral.mjs), and
// the neutral answer written back as GenerateContentResponse objects (a JSON array or `data:` events when streamed with
// `alt=sse`). Gemini names no tool call: a call gets an id here, and a functionResponse is matched to the open call of
// its name. A model part's thought signature rides the part's `provider` and comes back on the same part.
import { parseArgs, anthropicToolChoice } from '../neutral.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

/** A generateContent request as the neutral form. `model`: the path's. */
export function geminiToNeutral(body, model) {
  const system = (body?.systemInstruction?.parts || []).filter((p) => str(p?.text)).map((p) => ({ text: p.text }));
  const messages = [];
  const open = new Map();   // name -> [ids] of calls not answered yet
  let n = 0;
  for (const c of Array.isArray(body?.contents) ? body.contents : []) {
    const role = c?.role === 'model' ? 'assistant' : 'user';
    const parts = [];
    for (const p of Array.isArray(c?.parts) ? c.parts : []) {
      const provider = p?.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : undefined;
      if (p?.functionCall) {
        const id = `toolu_gem_${n++}`;
        const name = str(p.functionCall.name);
        open.set(name, [...(open.get(name) || []), id]);
        parts.push({ type: 'toolCall', id, name, input: p.functionCall.args ?? {}, ...(provider ? { provider } : {}) });
      } else if (p?.functionResponse) {
        const name = str(p.functionResponse.name);
        const ids = open.get(name) || [];
        const id = ids.shift() || `toolu_gem_${n++}`;
        open.set(name, ids);
        parts.push({ type: 'toolResult', id, content: JSON.stringify(p.functionResponse.response ?? {}) });
      } else if (p?.thought === true && str(p.text)) {
        parts.push({ type: 'thinking', text: p.text, ...(provider ? { provider } : {}) });
      } else if (str(p?.text)) {
        parts.push({ type: 'text', text: p.text, ...(provider ? { provider } : {}) });
      } else if (p?.inlineData?.data) {
        parts.push({ type: 'image', mediaType: str(p.inlineData.mimeType), data: p.inlineData.data });
      }
    }
    messages.push({ role, parts });
  }
  const declarations = (Array.isArray(body?.tools) ? body.tools : []).flatMap((t) => t?.functionDeclarations || []);
  const mode = body?.toolConfig?.functionCallingConfig?.mode;
  const g = body?.generationConfig || {};
  const budget = Number(g.thinkingConfig?.thinkingBudget);
  return {
    model: str(model),
    system,
    messages,
    tools: declarations.filter((d) => d?.name).map((d) => ({ name: d.name, description: str(d.description), schema: d.parametersJsonSchema || d.parameters || { type: 'object', properties: {} } })),
    toolChoice: anthropicToolChoice(mode === 'ANY' ? 'any' : mode === 'NONE' ? 'none' : mode === 'AUTO' ? 'auto' : null),
    maxOutputTokens: Number(g.maxOutputTokens) || undefined,
    temperature: Number.isFinite(g.temperature) ? g.temperature : undefined,
    effort: str(g.thinkingConfig?.thinkingLevel).toLowerCase() || (budget > 16000 ? 'high' : budget > 4000 ? 'medium' : budget > 0 ? 'low' : undefined),
  };
}

const FINISH = Object.freeze({ end: 'STOP', toolUse: 'STOP', length: 'MAX_TOKENS', refusal: 'SAFETY' });

/** Writes neutral events as Gemini GenerateContentResponse objects. Returns `{ onEvent, onDone, onError }`. */
export function geminiRenderer({ stream, model, out }) {
  const parts = [];             // the whole answer's parts (the one-body answer)
  const calls = new Map();      // neutral index -> { name, args }
  let usage = null;
  let finish = 'STOP';
  const usageMetadata = () => (usage ? { usageMetadata: { promptTokenCount: usage.input, candidatesTokenCount: usage.output, totalTokenCount: usage.input + usage.output } } : {});
  const send = (ps, extra = {}) => {
    if (!stream) return;
    out.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: ps }, index: 0, ...extra }], modelVersion: model, ...usageMetadata() })}\n\n`);
  };
  let signature = '';
  return {
    onEvent(e) {
      if (e.type === 'text' && e.text) { const p = { text: e.text }; parts.push(p); send([p]); }
      else if (e.type === 'thinking') {
        if (e.signature) { signature = e.signature; return; }
        if (e.text) { const p = { text: e.text, thought: true }; parts.push(p); send([p]); }
      } else if (e.type === 'toolCallStart') calls.set(e.index, { name: e.name, args: '' });
      else if (e.type === 'toolCallInput') { const c = calls.get(e.index); if (c) c.args += e.json; }
      else if (e.type === 'toolCallEnd') {
        const c = calls.get(e.index);
        if (!c) return;
        const p = { functionCall: { name: c.name, args: parseArgs(c.args) }, ...(signature ? { thoughtSignature: signature } : {}) };
        signature = '';
        parts.push(p);
        send([p]);
      } else if (e.type === 'usage') usage = { input: e.input, output: e.output };
      else if (e.type === 'stop') finish = FINISH[e.reason] || 'STOP';
    },
    onDone() {
      if (stream) { send([], { finishReason: finish }); out.end(); return; }
      out.json(200, { candidates: [{ content: { role: 'model', parts }, finishReason: finish, index: 0 }], modelVersion: model, ...usageMetadata() });
    },
    onError(status, body) {
      const message = str(body?.error?.message) || 'gateway error';
      out.json(status, { error: { code: status, message, status: status === 401 ? 'UNAUTHENTICATED' : status === 429 ? 'RESOURCE_EXHAUSTED' : 'INTERNAL' } });
    },
  };
}
