'use strict';

const DDP_DECODER_VERSION = '1.1.0';
const MESSAGE_TYPES = new Set(['connect', 'connected', 'failed', 'ping', 'pong', 'sub', 'unsub', 'nosub', 'ready', 'added', 'changed', 'removed', 'updated', 'result', 'method', 'error', 'addedBefore', 'movedBefore']);

/**
 * Decode recognizable Meteor DDP JSON messages from one WebSocket text frame.
 * The raw frame stays the evidence; this is a derived, versioned interpretation.
 * Returns { messages, error } so decode failures are reportable instead of silent.
 */
function decodeDdp(payload) {
  if (typeof payload !== 'string' || payload.length === 0) return { messages: [], error: null };
  let text = payload;
  let framing = 'plain';
  // SockJS websocket transports wrap a batch of DDP JSON strings as a JSON array prefixed by "a".
  if (text[0] === 'a' && text[1] === '[') {
    framing = 'sockjs-array';
    try { const batch = JSON.parse(text.slice(1)); if (Array.isArray(batch)) text = batch; else return { messages: [], error: 'sockjs-prefix-without-array' }; }
    catch (error) { return { messages: [], error: `sockjs-batch-parse-failed: ${error.message}` }; }
  } else if (text === 'o' || text === 'h' || text[0] === 'c') return { messages: [], error: null };
  else if (text[0] === '[') {
    // SockJS client → server frames are bare JSON arrays of DDP JSON strings (no "a" prefix).
    try { const batch = JSON.parse(text); if (Array.isArray(batch) && batch.every((x) => typeof x === 'string')) { framing = 'sockjs-client-array'; text = batch; } }
    catch (_) { /* not an array of strings; fall through to plain parsing */ }
  }
  const candidates = Array.isArray(text) ? text : [text];
  const messages = []; let error = null;
  for (const candidate of candidates) {
    let message;
    try { message = typeof candidate === 'string' ? JSON.parse(candidate) : candidate; }
    catch (parseError) { if (/^\s*[[{]/.test(String(candidate))) error = `json-parse-failed: ${parseError.message}`; continue; }
    if (!message || typeof message !== 'object' || Array.isArray(message) || !MESSAGE_TYPES.has(message.msg)) continue;
    messages.push({
      protocol: 'meteor-ddp', decoder: 'json-best-effort', framing,
      message_type: message.msg,
      message_id: typeof message.id === 'string' ? message.id : undefined,
      method: typeof message.method === 'string' ? message.method : undefined,
      subscription_id: typeof message.sub === 'string' ? message.sub : typeof message.id === 'string' && ['sub', 'unsub', 'ready', 'nosub'].includes(message.msg) ? message.id : undefined,
      collection: typeof message.collection === 'string' ? message.collection : undefined,
      document_id: message.id && ['added', 'changed', 'removed', 'addedBefore', 'movedBefore'].includes(message.msg) ? message.id : undefined,
      fields: message.fields, params: message.params, version: message.version, support: message.support, session: message.session,
      raw_message: message
    });
  }
  return { messages, error };
}

module.exports = { decodeDdp, DDP_DECODER_VERSION };
