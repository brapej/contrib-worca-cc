// src/core/engines/acp/client.mjs — a small JSON-RPC 2.0 client over line-delimited JSON, for a harness driven over the
// Agent Client Protocol on its stdin and stdout (the harness contract, step 11). In-house, like every other CLI stream
// reader in worca: ACP has a v1 and a v2 with different update shapes, and dependencies are pinned exactly. The
// protocol version the agent answers at `initialize` is checked against the one worca was built for.
//   createAcpClient({ send, onNotification, onRequest }) → { request, notify, receive, close }
//     send(line)                 writes one JSON line to the agent
//     onNotification(method, p)  an agent notification (session/update …)
//     onRequest(method, p)       an agent request (session/request_permission …): its resolved value is the result,
//                                a throw is the error answer. A method nobody handles is answered "method not found".

/** The ACP protocol version this client speaks (`initialize` checks the agent's answer). */
export const ACP_PROTOCOL_VERSION = 1;

/** JSON-RPC error codes worca answers with. */
export const RPC_ERRORS = Object.freeze({ parse: -32700, methodNotFound: -32601, internal: -32603 });

/** An error the agent answered a request with: `code`, `data` beside the message. */
export class AcpError extends Error {
  constructor(method, error) {
    super(`${method}: ${error?.message || 'the agent answered with an error'}`);
    this.name = 'AcpError';
    this.code = error?.code ?? null;
    this.data = error?.data ?? null;
  }
}

export function createAcpClient({ send, onNotification = () => {}, onRequest = null } = {}) {
  if (typeof send !== 'function') throw new TypeError('createAcpClient: send is required');
  let nextId = 1;
  let closed = null;
  const pending = new Map();   // id -> { method, resolve, reject }
  const write = (msg) => send(JSON.stringify({ jsonrpc: '2.0', ...msg }));

  const answer = async (id, method, params) => {
    if (typeof onRequest !== 'function') return write({ id, error: { code: RPC_ERRORS.methodNotFound, message: `${method} is not handled` } });
    try {
      const result = await onRequest(method, params);
      if (result === undefined) return write({ id, error: { code: RPC_ERRORS.methodNotFound, message: `${method} is not handled` } });
      write({ id, result });
    } catch (err) {
      write({ id, error: { code: RPC_ERRORS.internal, message: String(err?.message || err) } });
    }
  };

  return {
    /** Send a request; resolves with its result, rejects with AcpError (or the close reason). */
    request(method, params = {}) {
      if (closed) return Promise.reject(closed);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        write({ id, method, params });
      });
    },
    /** Send a notification (no answer). */
    notify(method, params = {}) { if (!closed) write({ method, params }); },
    /** One line from the agent. Returns false when it is not JSON-RPC (a stray log line). */
    receive(line) {
      let msg;
      try { msg = JSON.parse(String(line)); } catch { return false; }
      if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return false;
      if (Object.hasOwn(msg, 'id') && !Object.hasOwn(msg, 'method')) {
        const p = pending.get(msg.id);
        if (!p) return true;
        pending.delete(msg.id);
        if (msg.error) p.reject(new AcpError(p.method, msg.error));
        else p.resolve(msg.result);
        return true;
      }
      if (typeof msg.method === 'string') {
        if (Object.hasOwn(msg, 'id')) answer(msg.id, msg.method, msg.params || {});
        else { try { onNotification(msg.method, msg.params || {}); } catch { /* a listener never breaks the stream */ } }
        return true;
      }
      return false;
    },
    /** The agent is gone: every open request rejects with `reason`. */
    close(reason = new Error('the agent closed the connection')) {
      if (closed) return;
      closed = reason;
      for (const p of pending.values()) p.reject(reason);
      pending.clear();
    },
    /** Requests still waiting for an answer. */
    pendingCount: () => pending.size,
  };
}

/**
 * `initialize`: worca's protocol version and capabilities (no file system or terminal of the client's own: the agent
 * uses its own tools, each asked for through session/request_permission). Throws when the agent speaks another version.
 * @returns {Promise<object>} the agent's answer
 */
export async function initializeAcp(client, { clientInfo = { name: 'worca' } } = {}) {
  const res = await client.request('initialize', {
    protocolVersion: ACP_PROTOCOL_VERSION,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo,
  });
  if (res?.protocolVersion !== ACP_PROTOCOL_VERSION) {
    throw Object.assign(new Error(`the agent speaks ACP version ${JSON.stringify(res?.protocolVersion)}; worca speaks ${ACP_PROTOCOL_VERSION}`), { errorClass: 'config' });
  }
  return res;
}
