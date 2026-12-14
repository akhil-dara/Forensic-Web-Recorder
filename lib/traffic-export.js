'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
/** For a request journaled from the session network layer: the outcome that layer reported, since no response event exists. */
function layerNote(r) { if (!r || r.source_id !== 'session.webrequest') return null; return r.webrequest_error ? `the network layer reported ${r.webrequest_error}; no response was recorded from that source` : r.webrequest_status_code ? `the network layer reported status ${r.webrequest_status_code}; no response headers or body were recorded from that source` : 'the network layer gave no outcome; no response was recorded from that source'; }
const archiver = require('archiver'); const { inside } = require('./safe-path'); // body paths come from the manifest: never read outside the case
const STREAM_MARKER = `__FWR_STREAM_BODY_${require('node:crypto').randomBytes(16).toString('hex')}__`;

function key(e) { return `${e.tab_id || ''}\0${e.target_session_id || ''}\0${e.request_id || ''}`; }
function headerLines(headers = {}) {
  if (Array.isArray(headers)) return headers.map((h) => `${h.name}: ${h.value}`);
  return Object.entries(headers || {}).flatMap(([name, value]) => (Array.isArray(value) ? value : String(value).split('\n')).map((v) => `${name}: ${v}`));
}
function parseUrl(value) { try { const u = new URL(value); return { scheme: u.protocol.slice(0, -1), host: u.hostname, port: u.port, path: `${u.pathname}${u.search}` || '/', query: [...u.searchParams].map(([name, val]) => ({ name, value: val })) }; } catch (_) { return { scheme: '', host: '', port: '', path: value || '/', query: [] }; } }
/** HAR cookie arrays from the Cookie request header and Set-Cookie response headers. */
function parseRequestCookies(headers) { const h = headers || {}; const raw = Object.keys(h).filter((k) => k.toLowerCase() === 'cookie').map((k) => h[k]).join('; '); return raw.split(';').map((pair) => pair.trim()).filter(Boolean).map((pair) => { const i = pair.indexOf('='); return { name: i < 0 ? pair : pair.slice(0, i), value: i < 0 ? '' : pair.slice(i + 1) }; }); }
function parseSetCookies(headers) { const out = []; Object.keys(headers || {}).forEach((k) => { if (k.toLowerCase() !== 'set-cookie') return; const raw = headers[k]; (Array.isArray(raw) ? raw : String(raw).split(/\n/)).forEach((line) => { const parts = String(line).split(';').map((x) => x.trim()); if (!parts[0]) return; const i = parts[0].indexOf('='); const cookie = { name: i < 0 ? parts[0] : parts[0].slice(0, i), value: i < 0 ? '' : parts[0].slice(i + 1) }; parts.slice(1).forEach((attr) => { const j = attr.indexOf('='); const key = (j < 0 ? attr : attr.slice(0, j)).toLowerCase(); const val = j < 0 ? true : attr.slice(j + 1); if (key === 'path') cookie.path = val; else if (key === 'domain') cookie.domain = val; else if (key === 'expires') { const t = Date.parse(val); if (Number.isFinite(t)) cookie.expires = new Date(t).toISOString(); } else if (key === 'max-age') cookie._maxAge = Number(val); else if (key === 'httponly') cookie.httpOnly = true; else if (key === 'secure') cookie.secure = true; else if (key === 'samesite') cookie.sameSite = String(val); }); out.push(cookie); }); }); return out; }
function httpDate(iso) { const time = Date.parse(iso); return Number.isFinite(time) ? new Date(time).toISOString() : new Date().toISOString(); }
const APP_VERSION = (() => { try { return require('../package.json').version; } catch (_) { return 'unknown'; } })();
const REASONS = require('node:http').STATUS_CODES;
const round = (n) => Math.round(n * 1000) / 1000;
/** HTTP version as HAR and Fiddler write it, from the protocol Chromium reported (h2, h3, http/1.1 ...). */
function httpVersionOf(protocol) { const p = String(protocol || '').toLowerCase(); if (p === 'h2' || p === 'http/2' || p === 'http/2.0') return 'http/2.0'; if (p === 'h3' || p.startsWith('h3-') || p === 'quic' || p.startsWith('http/3')) return 'h3'; if (p === 'http/1.1') return 'http/1.1'; if (p === 'http/1.0') return 'http/1.0'; return 'unknown'; }
/** The URL without its #fragment: a fragment never goes on the wire (HAR 1.2: "fragments are not included"). */
function wireUrl(value) { try { const u = new URL(value); const fragment = u.hash; u.hash = ''; return { url: u.href, fragment: fragment ? fragment.slice(1) : '' }; } catch (_) { return { url: String(value || ''), fragment: '' }; } }
const lower = (o, name) => { const k = Object.keys(o || {}).find((x) => x.toLowerCase() === name); return k === undefined ? undefined : o[k]; };
/** HAR timings from Chromium's resource timing (ms since request_time; -1 where a phase did not happen), else from event times. */
function harTimings(request, response, complete) {
  const t = response && response.timing; const done = complete && complete.timestamp_browser;
  if (t && Number.isFinite(t.request_time) && t.send_start >= 0) {
    const span = (a, b) => (a >= 0 && b >= 0 ? round(b - a) : -1);
    const blocked = round([t.dns_start, t.connect_start, t.send_start].find((x) => x >= 0) || 0);
    const timings = { blocked, dns: span(t.dns_start, t.dns_end), connect: span(t.connect_start, t.connect_end), send: Math.max(0, span(t.send_start, t.send_end)), wait: Math.max(0, round(t.receive_headers_end - t.send_end)), receive: done ? Math.max(0, round((done - t.request_time) * 1000 - t.receive_headers_end)) : 0, ssl: span(t.ssl_start, t.ssl_end) };
    return { timings, source: done ? 'chromium-resource-timing' : response.redirect ? 'chromium-resource-timing (redirect: no body)' : 'chromium-resource-timing; end of body not recorded' };
  }
  const at = (e) => (e && Number.isFinite(e.timestamp_browser) ? e.timestamp_browser * 1000 : e && Number.isFinite(Date.parse(e.timestamp_utc)) ? Date.parse(e.timestamp_utc) : null);
  const a = at(request); const b = at(response); const c = at(complete);
  if (a !== null && b !== null) return { timings: { blocked: -1, dns: -1, connect: -1, send: 0, wait: Math.max(0, round(b - a)), receive: c !== null ? Math.max(0, round(c - b)) : 0, ssl: -1 }, source: 'event-times (no resource timing recorded)' };
  return { timings: { blocked: -1, dns: -1, connect: -1, send: 0, wait: 0, receive: 0, ssl: -1 }, source: 'not recorded' };
}
const harTime = (t) => round(['blocked', 'dns', 'connect', 'send', 'wait', 'receive'].reduce((sum, k) => sum + (t[k] > 0 ? t[k] : 0), 0));
/** Request head for Fiddler: absolute URL (as Fiddler writes it), a Host header, and no HTTP/2 pseudo-headers. */
function sazRequestHead(method, url, headers) {
  const target = wireUrl(url).url.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:');
  let host = lower(headers, ':authority'); try { if (!host) host = new URL(target).host; } catch (_) { host = host || ''; }
  const lines = headerLines(headers).filter((l) => !l.startsWith(':') && !/^host\s*:/i.test(l));
  return `${method} ${target} HTTP/1.1\r\n${host ? `Host: ${host}\r\n` : ''}${lines.join('\r\n')}${lines.length ? '\r\n' : ''}\r\n`;
}
/** Response head for Fiddler. Chromium hands over the body already decoded, so headers that describe the wire encoding are kept under X-FWR-Original-* names and Content-Length states the stored bytes. */
function sazResponseHead(response, headers, storedBytes) {
  const status = response.status || 0; const given = response.status_text || response.statusText || '';
  let lines = headerLines(headers).filter((l) => !l.startsWith(':'));
  if (storedBytes !== null) {
    const changed = (name, value) => value !== undefined && !(name === 'content-length' && String(value).trim() === String(storedBytes));
    const out = [];
    for (const l of lines) { const name = l.slice(0, l.indexOf(':')).trim().toLowerCase(); const value = l.slice(l.indexOf(':') + 1).trim(); if (['content-encoding', 'transfer-encoding', 'content-length'].includes(name) && changed(name, value)) out.push(`X-FWR-Original-${name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('-')}: ${value}`); else if (name !== 'content-length') out.push(l); }
    out.push(`Content-Length: ${storedBytes}`); lines = out;
  }
  return { head: `HTTP/1.1 ${status} ${given || REASONS[status] || ''}`.trimEnd() + `\r\n${lines.join('\r\n')}\r\n\r\n`, reasonSynthesized: !given && Boolean(REASONS[status]) };
}

async function* base64File(file) {
  const stream = fs.createReadStream(file, { highWaterMark: 64 * 1024 });
  let carry = Buffer.alloc(0);
  for await (const chunk of stream) {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    const keep = data.length % 3;
    const complete = data.length - keep;
    if (complete) yield data.subarray(0, complete).toString('base64');
    carry = keep ? Buffer.from(data.subarray(complete)) : Buffer.alloc(0);
  }
  if (carry.length) yield carry.toString('base64');
}
function streamToPromise(output, archive) {
  return new Promise((resolve, reject) => {
    output.once('close', resolve); output.once('error', reject); archive.once('error', reject);
    archive.pipe(output); archive.finalize().catch(reject);
  });
}

// The bytes a request body carried. A binary body (encrypted output, an image, a protocol buffer) is journaled as text that is not
// those bytes read as UTF-8 (Chromium gives them as Latin-1 text, or with replacement characters), with the exact bytes beside it
// as post_data_base64: those are written. Otherwise the text is the body, as UTF-8. null when the exact bytes were cut short.
function requestBodyBytes(request) {
  if (typeof request.post_data_base64 === 'string') return request.post_data_base64_truncated ? null : Buffer.from(request.post_data_base64, 'base64');
  return request.post_data === undefined ? Buffer.alloc(0) : Buffer.from(request.post_data, 'utf8');
}
async function exportTraffic({ caseDir, caseId, events, artifacts, outDir = caseDir }) {
  // A request journaled in one session can be answered in another (a page requests a worker script; the worker's own session
  // delivers the response). Chromium request ids are unique, so such events are moved onto the session that holds the request.
  { const own = new Set(); const sessionOf = new Map();
    for (const e of events) if (e.type === 'network-request') { own.add(key(e)); const tk = `${e.tab_id || ''}\0${e.request_id || ''}`; if (!sessionOf.has(tk)) sessionOf.set(tk, e.target_session_id || null); }
    const rehome = (e) => { if (!e || !e.request_id || own.has(key(e))) return e; const target = sessionOf.get(`${e.tab_id || ''}\0${e.request_id}`); if (target === undefined || target === (e.target_session_id || null)) return e; return { ...e, target_session_id: target, response_session_id: e.target_session_id }; };
    events = events.map(rehome); artifacts = artifacts.map(rehome); }
  const requestChains = new Map(); const responses = new Map(); const bodyArtifacts = new Map(); const extraRequest = new Map(); const extraResponse = new Map(); const completes = new Map(); const failures = new Map(); const partialArtifacts = new Map();
  for (const artifact of artifacts) if (artifact.kind === 'response-body') bodyArtifacts.set(`${artifact.tab_id || ''}\0${artifact.target_session_id || ''}\0${artifact.request_id || ''}`, artifact);
  // bytes of an answer whose transfer did not end: kept in the case under their own kind; exports name them and never present them as the body
  for (const artifact of artifacts) if (artifact.kind === 'response-body-partial') partialArtifacts.set(`${artifact.tab_id || ''}\0${artifact.target_session_id || ''}\0${artifact.request_id || ''}`, artifact);
  const partialNote = (request) => { const a = partialArtifacts.get(`${request.tab_id || ''}\0${request.target_session_id || ''}\0${request.request_id || ''}`); return a ? `${a.size} bytes had arrived when ${a.transfer_state === 'aborted' ? 'the request ended' : 'the recording finished'}; kept in the case as ${a.path} (sha256 ${a.sha256}); not placed here as the body` : undefined; };
  for (const event of events) {
    if (event.type === 'network-request') {
      const chain = requestChains.get(key(event)) || [];
      chain.push(event);
      requestChains.set(key(event), chain);
    }
    else if (event.type === 'network-response') responses.set(key(event), event);
    else if (event.type === 'network-request-cookies') { const list = extraRequest.get(key(event)) || []; list.push(event); extraRequest.set(key(event), list); }
    else if (event.type === 'network-response-cookies') { const list = extraResponse.get(key(event)) || []; list.push(event); extraResponse.set(key(event), list); }
    else if (event.type === 'network-complete') completes.set(key(event), event);
    else if (event.type === 'network-failed') failures.set(key(event), event);
  }
  // Chromium strips Cookie / Set-Cookie from the main request/response events; the *ExtraInfo events carry them. Merge for export.
  // Each hop of a redirect chain gets its own extra info. The journal holds a cookie record only for hops that carried cookies, so records are
  // placed in journal order: a request record goes to the current hop or the next one (it can arrive before its request event) when host and
  // path agree; a response record goes to the hop whose redirect Location it names, else to the current hop (or the one before, if it arrived
  // late) when the status agrees. A record that fits no hop is reported, never attached to another hop.
  const requestExtraFor = new Map(); const responseExtraFor = new Map(); const unassignedExtra = [];
  // A WebSocket's opening handshake has no request event of its own; its cookie records are kept for the socket.
  const socketKeys = new Set(events.filter((e) => /^websocket-/.test(e.type)).map(key)); const wsRequestExtra = new Map(); const wsResponseExtra = new Map();
  { const seen = new Map();
    const hopTarget = (request) => { try { const u = new URL(request.url); return { host: u.host, path: u.pathname + u.search, scheme: u.protocol.slice(0, -1) }; } catch (_) { return null; } };
    const fitsHop = (request, h) => { const want = hopTarget(request); const host = lower(h, ':authority') || lower(h, 'host'); const p = lower(h, ':path'); const scheme = lower(h, ':scheme'); return Boolean(want) && host === want.host && (p === undefined || p === want.path) && (scheme === undefined || scheme === want.scheme); };
    const report = (e, why) => unassignedExtra.push({ type: e.type, request_id: e.request_id, tab_id: e.tab_id, target_session_id: e.target_session_id, event_id: e.event_id, status_code: e.status_code, host: lower(e.extra_headers, ':authority') || lower(e.extra_headers, 'host'), cookies_sent: e.sent, set_cookie_count: (e.set_cookie_lines || []).length, reason: why });
    for (const e of events) {
      const id = key(e);
      if (e.type === 'network-request') { seen.set(id, (seen.get(id) || 0) + 1); continue; }
      if (e.type !== 'network-request-cookies' && e.type !== 'network-response-cookies') continue;
      const chain = requestChains.get(id);
      if (!chain && socketKeys.has(id)) { const m = e.type === 'network-request-cookies' ? wsRequestExtra : wsResponseExtra; if (m.has(id)) report(e, 'a second handshake record for this WebSocket'); else m.set(id, e); continue; }
      if (!chain) { report(e, 'no request with this id was journaled'); continue; }
      const n = seen.get(id) || 0;
      if (e.type === 'network-request-cookies') {
        const h = e.extra_headers || {}; const hasHost = Boolean(lower(h, ':authority') || lower(h, 'host'));
        const fitting = [n - 1, n].filter((i) => i >= 0 && i < chain.length && !requestExtraFor.has(chain[i]) && (hasHost ? fitsHop(chain[i], h) : i === n - 1));
        if (fitting.length > 1) { report(e, 'fits two hops equally (same host and path, and the record does not name its scheme): not attached to either'); continue; }
        const pick = fitting[0];
        if (pick === undefined) report(e, hasHost ? 'host and path match neither the current request hop nor the next one' : 'no host in the record and the current hop already has one'); else requestExtraFor.set(chain[pick], e);
      } else {
        const statusOf = (i) => (chain[i + 1]?.redirect_response ? chain[i + 1].redirect_response.status : i === chain.length - 1 ? responses.get(id)?.status : undefined);
        let pick;
        const loc = lower(e.extra_headers, 'location');
        if (loc) { const i = chain.findIndex((r, j) => { if (j >= chain.length - 1 || responseExtraFor.has(r)) return false; try { return new URL(loc, r.url).href === chain[j + 1].url; } catch (_) { return false; } }); if (i >= 0) pick = i; }
        if (pick === undefined) pick = [n - 1, n - 2].find((i) => i >= 0 && !responseExtraFor.has(chain[i]) && (e.status_code === undefined || statusOf(i) === undefined || statusOf(i) === e.status_code));
        if (pick === undefined) report(e, 'status and Location match no hop that is current or just before'); else responseExtraFor.set(chain[pick], e);
      }
    }
  }
  // Chromium strips Cookie / Set-Cookie from the main request/response events; the *ExtraInfo events carry them. Merge for export.
  const mergedRequestHeaders = (request) => { const extra = requestExtraFor.get(request); if (!extra?.extra_headers) return request.request_headers || {}; const out = { ...(request.request_headers || {}) }; Object.keys(extra.extra_headers).forEach((k) => { if (!Object.keys(out).some((o) => o.toLowerCase() === k.toLowerCase())) out[k] = extra.extra_headers[k]; }); return out; };
  const mergedResponseHeaders = (request, response) => { const extra = responseExtraFor.get(request); if (!extra) return response.response_headers || {}; const out = { ...(response.response_headers || {}) }; if (extra.set_cookie_lines?.length) out['Set-Cookie'] = extra.set_cookie_lines; Object.keys(extra.extra_headers || {}).forEach((k) => { if (k.toLowerCase() !== 'set-cookie' && !Object.keys(out).some((o) => o.toLowerCase() === k.toLowerCase())) out[k] = extra.extra_headers[k]; }); return out; };
  // WebSocket connections (handshake, frames, decoded protocol messages, close) and EventSource messages, keyed like requests.
  const sockets = new Map(); const decodedByRaw = new Map(); const eventSource = new Map(); const wsFrameCount = {};
  const socketOf = (e) => { const k = key(e); let s = sockets.get(k); if (!s) { s = { key: k, request_id: e.request_id, tab_id: e.tab_id, url: e.url || '', opened: null, closed: null, initiator: null, handshake_request: null, handshake_response: null, frames: [], errors: [], truncated_frames: 0 }; sockets.set(k, s); } if (e.url && !s.url) s.url = e.url; return s; };
  for (const event of events) {
    const t = event.type;
    if (t === 'websocket-open') { const s = socketOf(event); s.opened = event.timestamp_utc; s.initiator = event.initiator || null; }
    else if (t === 'websocket-handshake-request') socketOf(event).handshake_request = event;
    else if (t === 'websocket-handshake-response') socketOf(event).handshake_response = event;
    else if (t === 'websocket-frame-sent' || t === 'websocket-frame-received') { const s = socketOf(event); s.frames.push({ event_id: event.event_id, direction: t === 'websocket-frame-sent' ? 'sent' : 'received', time_utc: event.timestamp_utc, opcode: event.opcode, mask: Boolean(event.mask), payload: event.payload || '', payload_length: event.payload_length, payload_truncated: Boolean(event.payload_truncated), payload_encoding: event.payload_encoding }); if (event.payload_truncated) s.truncated_frames += 1; }
    else if (t === 'websocket-frame-error') socketOf(event).errors.push({ time_utc: event.timestamp_utc, message: event.error_message });
    else if (t === 'websocket-closed') socketOf(event).closed = event.timestamp_utc;
    else if (t === 'protocol-message' && event.raw_event_id) { const list = decodedByRaw.get(event.raw_event_id) || []; list.push(event); decodedByRaw.set(event.raw_event_id, list); }
    else if (t === 'eventsource-message') { const list = eventSource.get(key(event)) || []; list.push({ time_utc: event.timestamp_utc, event_name: event.event_name, sse_event_id: event.sse_event_id, data: event.data, data_length: event.data_length }); eventSource.set(key(event), list); }
  }
  const wsRequestHeaders = (sock) => { const out = { ...(sock.handshake_request?.headers || {}) }; const x = wsRequestExtra.get(sock.key); Object.keys(x?.extra_headers || {}).forEach((k) => { if (!Object.keys(out).some((o) => o.toLowerCase() === k.toLowerCase())) out[k] = x.extra_headers[k]; }); return out; };
  const wsResponseHeaders = (sock) => { const out = { ...(sock.handshake_response?.headers || {}) }; const x = wsResponseExtra.get(sock.key); if (x?.set_cookie_lines?.length) out['Set-Cookie'] = x.set_cookie_lines; Object.keys(x?.extra_headers || {}).forEach((k) => { if (k.toLowerCase() !== 'set-cookie' && !Object.keys(out).some((o) => o.toLowerCase() === k.toLowerCase())) out[k] = x.extra_headers[k]; }); return out; };
  const decodedSummary = (frame) => (decodedByRaw.get(frame.event_id) || []).map((m) => ({ protocol: m.protocol, decoder: m.source_id, message_type: m.message_type, method: m.method, message_id: m.message_id, subscription_id: m.subscription_id, collection: m.collection, document_id: m.document_id, params: m.params, result: m.result, error: m.error, sensitive_method: m.sensitive_method, chain: m.chain, derived_event_id: m.event_id }));
  const epochSeconds = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? t / 1000 : 0; };
  const paired = [];
  for (const [id, chain] of requestChains) {
    for (let i = 0; i < chain.length; i++) {
      const request = chain[i];
      const redirect = chain[i + 1]?.redirect_response;
      const last = i === chain.length - 1;
      // Only the last request with this id can own the response: an earlier one without a redirect response was followed by another request reusing the id.
      const response = redirect ? { ...redirect, response_headers: redirect.response_headers || redirect.headers, status_text: redirect.status_text || redirect.statusText, mime_type: lower(redirect.headers, 'content-type') || '', protocol: redirect.protocol || 'unknown', redirect: true } : last ? responses.get(id) : null;
      const failure = last ? failures.get(id) || null : null;
      if (response) paired.push({ request, response, body: redirect ? null : bodyArtifacts.get(id), complete: redirect ? null : completes.get(id), failure });
      // A request that was never answered stays in both exports, marked as such; nothing is invented for it.
      else paired.push({ request, response: null, body: null, complete: null, failure, superseded: !last });
    }
  }
  // A response whose request event was never journaled (an out-of-process frame can start loading before recording attaches to it) is kept: the HAR gets it with an empty method and a note, the SAZ lists it in its metadata.
  for (const [id, response] of responses) {
    if (requestChains.has(id)) continue;
    paired.push({ request: { tab_id: response.tab_id, window_id: response.window_id, target_session_id: response.target_session_id, request_id: response.request_id, url: response.url || '', method: '', request_headers: {}, timestamp_utc: response.timestamp_utc, timestamp_browser: response.timestamp_browser, notJournaled: true }, response, body: bodyArtifacts.get(id), complete: completes.get(id) });
  }
  paired.sort((a, b) => (Date.parse(a.request.timestamp_utc) || 0) - (Date.parse(b.request.timestamp_utc) || 0));
  const harPath = path.join(outDir, 'traffic.har');
  const harFile = fs.createWriteStream(harPath, { mode: 0o600 });
  const write = (chunk) => new Promise((resolve, reject) => { if (harFile.write(chunk)) resolve(); else { const onDrain = () => { harFile.off('error', onError); resolve(); }; const onError = (error) => { harFile.off('drain', onDrain); reject(error); }; harFile.once('drain', onDrain); harFile.once('error', onError); } }); // one listener pair per stalled write, removed again (they used to pile up on large exports)
  try {
    await write(`{"log":{"version":"1.2","creator":{"name":"Forensic Web Recorder","version":${JSON.stringify(APP_VERSION)}},"pages":[],"entries":[\n`);
    for (let i = 0; i < paired.length; i++) {
      const { request, response, body, complete, failure, superseded } = paired[i];
      const answerInExtra = !response ? responseExtraFor.get(request) : null;
      const parsed = parseUrl(request.url); const wire = wireUrl(request.url);
      const reqHeadersObj = mergedRequestHeaders(request); const resHeadersObj = response ? mergedResponseHeaders(request, response) : {};
      const pairs = (o) => headerLines(o).map((s) => { const n = s.indexOf(':', 1); return { name: s.slice(0, n), value: s.slice(n + 1).trim() }; });
      const version = httpVersionOf(response && response.protocol);
      const { timings, source: timingSource } = response ? harTimings(request, response, complete) : { timings: { blocked: -1, dns: -1, connect: -1, send: 0, wait: 0, receive: 0, ssl: -1 }, source: 'not answered' };
      const contentType = (response && (response.mime_type || lower(response.response_headers, 'content-type'))) || '';
      const reqType = lower(reqHeadersObj, 'content-type');
      const entry = {
        startedDateTime: httpDate(request.timestamp_utc), time: harTime(timings),
        _resourceType: String(request.resource_type || 'other').toLowerCase(), _initiator: request.initiator || undefined,
        request: { method: request.notJournaled ? '' : (request.method || 'GET'), url: wire.url, httpVersion: response ? version : '', headers: pairs(reqHeadersObj), queryString: parsed.query, cookies: parseRequestCookies(reqHeadersObj), headersSize: -1, bodySize: request.post_data !== undefined ? (requestBodyBytes(request) ? requestBodyBytes(request).length : -1) : request.has_post_data ? -1 : 0, postData: request.post_data === undefined ? undefined : { mimeType: reqType || 'text/plain', text: request.post_data, ...(typeof request.post_data_base64 === 'string' ? { _bytesBase64: request.post_data_base64, _bytesBase64Truncated: Boolean(request.post_data_base64_truncated) || undefined, _textNote: 'text is the browser' + String.fromCharCode(39) + 's text form of a binary body; the bytes sent are _bytesBase64' } : {}), ...(/x-www-form-urlencoded/i.test(reqType || '') ? { params: [...new URLSearchParams(request.post_data)].map(([name, value]) => ({ name, value })) } : {}), _truncated: Boolean(request.post_data_truncated) } },
        response: response
          ? { status: response.status || 0, statusText: response.status_text || response.statusText || '', httpVersion: version, headers: pairs(resHeadersObj), cookies: parseSetCookies(resHeadersObj), content: { size: body ? body.size : 0, mimeType: contentType || 'x-unknown', ...(body ? { encoding: 'base64', text: STREAM_MARKER } : {}), _bodyCaptured: Boolean(body), ...(body ? {} : { _bodyOmission: response.redirect ? 'redirect response: Chromium does not expose its body' : 'not captured or unavailable' }) }, redirectURL: response.redirect ? (lower(response.headers, 'location') || '') : '', headersSize: -1, bodySize: -1, _transferSize: complete && Number.isFinite(complete.encoded_data_length) ? complete.encoded_data_length : undefined, _fetchedViaServiceWorker: Boolean(response.from_service_worker), _error: failure ? failure.error_text || 'failed' : undefined }
          : { status: 0, statusText: '', httpVersion: '', headers: [], cookies: [], content: { size: 0, mimeType: 'x-unknown' }, redirectURL: '', headersSize: -1, bodySize: -1, _transferSize: 0, _error: failure ? failure.error_text || 'failed' : superseded ? 'another request with the same id followed without a redirect response' : (layerNote(request) || 'no response observed before the case ended') },
        cache: {}, timings,
        _fromCache: response && (response.from_disk_cache || response.from_prefetch_cache || response.from_memory_cache) ? (response.from_disk_cache ? 'disk' : response.from_prefetch_cache ? 'prefetch' : 'memory') : undefined,
        serverIPAddress: response && response.remote_ip ? String(response.remote_ip).replace(/^\[|\]$/g, '') : undefined,
        _fwr: { partialBody: response ? partialNote(request) : undefined, tabId: request.tab_id, source: request.source_id === 'session.webrequest' ? 'case session network layer: no DevTools event for this request, request headers not recorded' : undefined, tabAttribution: request.source_id === 'session.webrequest' ? request.tab_attribution : undefined, targetSessionId: request.target_session_id, requestId: request.request_id, responseSessionId: response && response.response_session_id ? response.response_session_id : undefined, requestNotJournaled: request.notJournaled ? 'only the response was recorded (the request started before recording attached to this frame or worker); startedDateTime is the time of the response' : undefined, urlFragment: wire.fragment || undefined, requestBodyStatus: request.upload_body_status, requestBodyTruncated: Boolean(request.post_data_truncated), redirect: Boolean(response && response.redirect), protocol: response ? response.protocol : undefined, serverPort: response ? response.remote_port : undefined, timingsSource: timingSource, bodyArtifact: body?.path, bodySha256: body?.sha256, addressSpace: response ? response.address_space : undefined, failed: failure ? { error: failure.error_text, canceled: Boolean(failure.canceled), corsError: failure.cors_error || undefined, blockedReason: failure.blocked_reason || undefined } : undefined, unanswered: !response && !failure ? true : undefined, superseded: superseded ? 'another request with the same id followed without a redirect response; this one has no response of its own' : undefined, serverAnswerSeenInExtraInfo: answerInExtra ? { status_code: answerInExtra.status_code, set_cookie_lines: answerInExtra.set_cookie_lines || [], headers: answerInExtra.extra_headers || {}, note: 'Chromium reported these response headers, but no response event: the response was not delivered to the page' } : undefined }
      };
      const sse = eventSource.get(key(request)); if (sse) { entry._resourceType = 'eventsource'; entry._eventSourceMessages = sse; }
      const serialized = JSON.stringify(entry);
      if (body) {
        const marker = JSON.stringify(STREAM_MARKER);
        const at = serialized.indexOf(marker);
        await write(`${i ? ',\n' : ''}${serialized.slice(0, at + 1)}`);
        for await (const chunk of base64File(inside(caseDir, body.path))) await write(chunk);
        await write(serialized.slice(at + marker.length - 1));
      } else await write(`${i ? ',\n' : ''}${serialized}`);
    }
    // WebSocket connections as HAR entries in the shape Chrome DevTools exports (_webSocketMessages), plus the recorder's decoded protocol messages.
    let wsIndex = 0;
    for (const s of sockets.values()) {
      const parsed = parseUrl(s.url);
      const reqHeadersObj = wsRequestHeaders(s); const resHeadersObj = wsResponseHeaders(s); const reqHeaders = headerLines(reqHeadersObj); const resHeaders = headerLines(resHeadersObj);
      const toPairs = (lines) => lines.map((l) => { const n = l.indexOf(':'); return { name: l.slice(0, n), value: l.slice(n + 1).trim() }; });
      const entry = {
        startedDateTime: httpDate(s.opened || s.handshake_request?.timestamp_utc || s.frames[0]?.time_utc), time: wsTimes(s).time,
        request: { method: 'GET', url: s.url, httpVersion: 'HTTP/1.1', headers: toPairs(reqHeaders), queryString: parsed.query, cookies: parseRequestCookies(reqHeadersObj), headersSize: -1, bodySize: 0 },
        response: { status: s.handshake_response?.status || 0, statusText: s.handshake_response ? (s.handshake_response.status_text || REASONS[s.handshake_response.status] || '') : '', httpVersion: 'HTTP/1.1', headers: toPairs(resHeaders), cookies: parseSetCookies(resHeadersObj), _error: s.handshake_response ? undefined : 'handshake answer not observed (frames only)', content: { size: 0, mimeType: 'x-unknown' }, redirectURL: '', headersSize: -1, bodySize: 0 },
        cache: {}, timings: wsTimes(s).timings,
        _resourceType: 'websocket',
        _webSocketMessages: s.frames.map((f) => ({ type: f.direction === 'sent' ? 'send' : 'receive', time: epochSeconds(f.time_utc), opcode: f.opcode, data: f.payload })),
        _fwr_connection: { request_id: s.request_id, tab_id: s.tab_id, opened_utc: s.opened, closed_utc: s.closed, initiator: s.initiator, frames: s.frames.length, frames_sent: s.frames.filter((f) => f.direction === 'sent').length, frames_received: s.frames.filter((f) => f.direction === 'received').length, truncated_frames: s.truncated_frames, errors: s.errors, handshake_observed: Boolean(s.handshake_request || s.handshake_response), note: 'frames are the journaled payloads (text, or CDP binary representation for opcode 2); truncated payloads are marked; decoded messages are derived and link to the raw frame event ids' },
        _fwr_decoded: s.frames.flatMap((f, i) => decodedSummary(f).map((m) => ({ frame_index: i, direction: f.direction, raw_event_id: f.event_id, ...m })))
      };
      await write(`${paired.length + wsIndex ? ',\n' : ''}${JSON.stringify(entry)}`); wsIndex += 1;
    }
    await write(`\n],"_fwrUnassignedExtraInfo":${JSON.stringify(unassignedExtra)}}}`);
    await new Promise((resolve, reject) => harFile.end(resolve).once('error', reject));
  } catch (error) { harFile.destroy(); throw error; }

  const sazPath = path.join(outDir, 'traffic.saz');
  const archive = archiver('zip', { zlib: { level: 1 } });
  const output = fs.createWriteStream(sazPath, { mode: 0o600 });
  const supplemental = { format: 'FWR-SAZ-supplement', note: 'HTTP sessions carry request/response bodies when captured. Each WebSocket connection is a session too: _c.txt/_s.txt hold the handshake, _w.txt a readable frame log, and websocket_sessions below the structured frames with decoded protocol messages (Meteor DDP, JSON-RPC). Fiddler shows the handshake; the frame log is a plain-text sidecar. Sessions whose bodies were not captured are kept with headers only and listed under omissions. Requests that were never answered are sessions without a response file, with the error in the x-fwr-failed flag.', omissions: [], not_network: [], responses_without_request: [], unassigned_extra_info: [], websocket_sessions: [], websocket_events: events.filter((e) => e.type.startsWith('websocket-') || e.type === 'protocol-message').map((e) => ({ event_id: e.event_id, type: e.type, request_id: e.request_id, protocol: e.protocol, message_type: e.message_type, payload_sha256: e.sha256 })) };
  for (const chain of requestChains.values()) for (let i = 0; i < chain.length; i++) {
    const request = chain[i];
    if (!responses.has(key(request)) && !chain[i + 1]?.redirect_response) supplemental.omissions.push({ request_id: request.request_id, url: request.url, reason: 'no-response-event-observed' });
  }
  const sessions = [];
  let number = 1;
  for (const pair of paired) {
    const { request, response, body, complete, failure, superseded } = pair; const answerInExtra = !response ? responseExtraFor.get(request) : null;
    // data:, blob: and similar addresses are produced inside the browser and never cross the network, so a network capture such as Fiddler's never holds them. They stay in the HAR and the journal.
    if (request.notJournaled) { supplemental.responses_without_request.push({ request_id: request.request_id, tab_id: request.tab_id, target_session_id: request.target_session_id, url: request.url, status: response.status, body_sha256: body?.sha256, note: 'the request event was not recorded (it started before recording attached to this frame or worker); the response and its body are in traffic.har and the case' }); continue; }
    if (!/^(https?|wss?):/i.test(request.url || '')) { supplemental.not_network.push({ request_id: request.request_id, tab_id: request.tab_id, scheme: String(request.url || '').split(':')[0], url_start: String(request.url || '').slice(0, 120) }); continue; }
    const exactBody = requestBodyBytes(request); const reqBody = exactBody || Buffer.alloc(0);
    const requestBodyKnown = !request.has_post_data || (['captured-text', 'no-request-body-observed'].includes(request.upload_body_status) && exactBody !== null);
    const responseBodyKnown = !response || Boolean(body) || [101, 204, 304].includes(response.status) || response.redirect || request.method === 'HEAD';
    // Every session is kept; a body that was not captured is flagged, never invented or dropped. A request that was never answered gets no response file.
    const bodyStatus = !response ? (failure ? `not-answered: ${failure.error_text || 'failed'}` : superseded ? 'not-answered: another request with the same id followed without a redirect response' : (layerNote(request) ? 'not-answered: ' + layerNote(request) : 'not-answered: no response observed before the case ended')) : !requestBodyKnown ? `request-body-${request.upload_body_status || 'unknown'}` : !responseBodyKnown ? (partialNote(request) ? 'response-body-partial: ' + partialNote(request) : 'response-body-not-captured') : (body ? 'captured' : 'none');
    if (response && (!responseBodyKnown || !requestBodyKnown)) supplemental.omissions.push({ request_id: request.request_id, url: request.url, reason: bodyStatus, note: 'session kept with headers only' });
    const url = parseUrl(request.url);
    const reqText = sazRequestHead(request.method || 'GET', request.url, mergedRequestHeaders(request));
    const id = String(number++).padStart(5, '0');
    archive.append(Readable.from((async function* () { yield reqText; yield reqBody; })()), { name: `raw/${id}_c.txt` });
    let reasonSynthesized = false;
    if (response) {
      const res = sazResponseHead(response, mergedResponseHeaders(request, response), body ? body.size : null); reasonSynthesized = res.reasonSynthesized;
      archive.append(Readable.from((async function* () { yield res.head; if (body) for await (const chunk of fs.createReadStream(inside(caseDir, body.path))) yield chunk; })()), { name: `raw/${id}_s.txt` });
    }
    const t = response && response.timing; const phase = (x, y) => (t && x >= 0 && y >= 0 ? Math.round(y - x) : undefined);
    const endAt = complete ? complete.timestamp_utc : response ? response.timestamp_utc : failure ? failure.timestamp_utc : request.timestamp_utc;
    archive.append(fiddlerSessionXml(Number(id), { bitFlags: (/^https:/i.test(request.url) ? 0x1 : 0) | (response && !responseBodyKnown ? 0x20000 : 0), begin: request.timestamp_utc, responded: response ? response.timestamp_utc : endAt, done: endAt, phases: { DNSTime: phase(t && t.dns_start, t && t.dns_end), TCPConnectTime: phase(t && t.connect_start, t && (t.ssl_start >= 0 ? t.ssl_start : t.connect_end)), HTTPSHandshakeTime: phase(t && t.ssl_start, t && t.ssl_end) }, flags: {
      'x-hostname': url.host, 'x-hostip': response && response.remote_ip ? String(response.remote_ip).replace(/^\[|\]$/g, '') : undefined, 'x-serverport': response ? response.remote_port : undefined,
      'x-responsebodytransferlength': complete && Number.isFinite(complete.encoded_data_length) ? complete.encoded_data_length : undefined,
      'x-processinfo': `forensic-web-recorder:${request.tab_id || 'tab'}`, 'x-fwr-tab': request.tab_id, 'x-fwr-request-id': request.request_id, 'x-fwr-event-id': request.event_id, 'x-fwr-url-fragment': wireUrl(request.url).fragment || undefined,
      'x-fwr-protocol': response ? response.protocol : undefined, 'x-fwr-http-version': response ? httpVersionOf(response.protocol) : undefined, 'x-fwr-address-space': response ? response.address_space : undefined, 'x-fwr-redirect': response && response.redirect ? 'true' : undefined,
      'x-fwr-reason-phrase': reasonSynthesized ? 'standard phrase for the status code; the server sent none (HTTP/2 and HTTP/3 have no reason phrase)' : undefined,
      'x-fwr-body-status': bodyStatus, 'x-fwr-body-decoded': body ? 'Chromium supplied the body decoded; the wire Content-Encoding, Transfer-Encoding and Content-Length are kept as X-FWR-Original-* headers' : undefined, 'x-fwr-sha256': body?.sha256, 'x-fwr-mime': response ? response.mime_type : undefined,
      'x-fwr-superseded': superseded ? 'another request with the same id followed without a redirect response' : undefined,
      'x-fwr-server-answer-extra-info': answerInExtra ? `${answerInExtra.status_code} (headers seen in Chromium's extra info; no response reached the page)` : undefined, 'x-fwr-server-answer-set-cookie': answerInExtra && (answerInExtra.set_cookie_lines || []).length ? answerInExtra.set_cookie_lines.join(' | ').slice(0, 2000) : undefined,
      'x-fwr-failed': failure ? [failure.error_text, failure.canceled ? 'canceled' : '', failure.cors_error ? `CORS ${failure.cors_error}` : '', failure.blocked_reason ? `blocked ${failure.blocked_reason}` : ''].filter(Boolean).join(' · ') : undefined,
      'ui-comments': `tab=${request.tab_id || '?'} request=${request.request_id || '?'} ${response ? `body=${bodyStatus}` : bodyStatus}`
    } }), { name: `raw/${id}_m.xml` });
    sessions.push({ session: Number(id), request_id: request.request_id, url: request.url, body_sha256: body?.sha256, body_status: bodyStatus });
  }
  for (const s of sockets.values()) {
    const id = String(number++).padStart(5, '0'); const url = parseUrl(s.url);
    const reqText = sazRequestHead('GET', s.url, wsRequestHeaders(s)); // headers only as journaled: none are invented when the handshake request was not observed
    const resText = s.handshake_response ? `HTTP/1.1 ${s.handshake_response.status || 0} ${s.handshake_response.status_text || REASONS[s.handshake_response.status] || ''}\r\n${headerLines(wsResponseHeaders(s)).join('\r\n')}\r\n\r\n` : null;
    const frameLog = [`# WebSocket ${s.url}`, `# connection ${s.request_id} · tab ${s.tab_id || ''} · opened ${s.opened || '?'} · closed ${s.closed || 'not observed'} · ${s.frames.length} frames${s.truncated_frames ? ` (${s.truncated_frames} truncated)` : ''}`, ''].concat(s.frames.map((f, i) => { const decoded = decodedSummary(f).map((m) => `${m.protocol}${m.message_type ? ' ' + m.message_type : ''}${m.method ? ' ' + m.method : ''}${m.collection ? ' ' + m.collection : ''}`).join('; '); return `---- #${i + 1} ${f.direction === 'sent' ? 'CLIENT->SERVER' : 'SERVER->CLIENT'} ${f.time_utc} opcode=${f.opcode} length=${f.payload_length}${f.payload_truncated ? ' TRUNCATED' : ''}${decoded ? ` decoded=[${decoded}]` : ''} ----\n${f.payload}`; })).join('\n');
    archive.append(reqText, { name: `raw/${id}_c.txt` }); if (resText) archive.append(resText, { name: `raw/${id}_s.txt` }); archive.append(fiddlerWebSocketFile(s.frames), { name: `raw/${id}_w.txt` }); archive.append(frameLog, { name: `fwr/${id}_websocket-log.txt` });
    archive.append(fiddlerSessionXml(Number(id), { bitFlags: (/^wss:/i.test(s.url) ? 0x1 : 0) | 0x40000, begin: s.opened || s.handshake_request?.timestamp_utc, responded: s.handshake_response?.timestamp_utc, done: s.closed, flags: {
      'x-hostname': url.host, 'x-processinfo': `forensic-web-recorder:${s.tab_id || 'tab'}`, 'x-fwr-tab': s.tab_id, 'x-fwr-request-id': s.request_id,
      'x-fwr-websocket': 'true', 'x-fwr-handshake': s.handshake_request && s.handshake_response ? 'observed' : s.handshake_response ? 'response observed, request not observed' : s.handshake_request ? 'request observed, response not observed' : 'not observed (frames only)', 'x-fwr-frames': s.frames.length, 'x-fwr-frame-log': `fwr/${id}_websocket-log.txt`, 'x-fwr-frames-rebuilt': 'Fiddler frames in _w.txt are rebuilt from the payloads Chromium reported, which arrive unmasked and decompressed: no mask, no compression bit', 'x-fwr-truncated-frames': s.truncated_frames || undefined,
      'ui-comments': `WebSocket · ${s.frames.length} frames${s.truncated_frames ? ` (${s.truncated_frames} truncated)` : ''} · readable log in fwr/${id}_websocket-log.txt`
    } }), { name: `raw/${id}_m.xml` });
    supplemental.websocket_sessions.push({ session: Number(id), request_id: s.request_id, tab_id: s.tab_id, url: s.url, opened_utc: s.opened, closed_utc: s.closed, initiator: s.initiator, truncated_frames: s.truncated_frames, errors: s.errors, frames: s.frames.map((f, i) => ({ index: i + 1, direction: f.direction, time_utc: f.time_utc, opcode: f.opcode, payload_length: f.payload_length, payload_truncated: f.payload_truncated, payload: f.payload, raw_event_id: f.event_id, decoded: decodedSummary(f) })) });
  }
  supplemental.eventsource_sessions = [...eventSource.entries()].map(([k, list]) => { const session = sessions.find((x) => x.request_id === k.split('\0')[2]); return { session: session?.session, request_id: k.split('\0')[2], messages: list }; });
  supplemental.sessions = sessions; supplemental.unassigned_extra_info = unassignedExtra;
  archive.append(JSON.stringify(supplemental, null, 2), { name: 'FWR-traffic-metadata.json' });
  archive.append(`<html><head><meta charset="utf-8"><title>Forensic Web Recorder SAZ</title></head><body><p>Forensic Web Recorder export: ${sessions.length} HTTP session(s) and ${sockets.size} WebSocket session(s). Open with Fiddler: File, Import Sessions, Archive. Recorder context (tab, request id, body sha256 and status) is in each session's flags; see FWR-traffic-metadata.json.</p></body></html>`, { name: '_index.htm' });
  archive.append('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="htm" ContentType="text/html"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="txt" ContentType="text/plain"/></Types>', { name: '[Content_Types].xml' });
  await streamToPromise(output, archive);
  return [
    { kind: 'har', path: 'traffic.har', mime: 'application/json', size: fs.statSync(harPath).size },
    { kind: 'saz', path: 'traffic.saz', mime: 'application/x-saz', size: fs.statSync(sazPath).size }
  ];
}

/** Fiddler session timestamp: ISO-8601 with seven fractional digits and an explicit offset. */
function fiddlerTime(iso) { const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return '0001-01-01T00:00:00.0000000+00:00'; return `${new Date(t).toISOString().replace(/\.(\d{3})Z$/, '.$10000')}+00:00`; }
/** A session's _m.xml in Fiddler's own schema (SessionTimers + SessionFlags), so Fiddler shows timings, server IP and our context columns. */
function fiddlerSessionXml(sid, { begin, responded, done, phases = {}, flags, bitFlags = 0 }) {
  const b = fiddlerTime(begin); const r = fiddlerTime(responded || begin); const d = fiddlerTime(done || responded || begin);
  const extra = Object.entries(phases).filter(([, v]) => Number.isFinite(v) && v >= 0).map(([k, v]) => ` ${k}="${v}"`).join('');
  const timers = `ClientConnected="${b}" ClientBeginRequest="${b}" GotRequestHeaders="${b}" ClientDoneRequest="${b}"${extra} ServerConnected="${b}" FiddlerBeginRequest="${b}" ServerGotRequest="${b}" ServerBeginResponse="${r}" GotResponseHeaders="${r}" ServerDoneResponse="${d}" ClientBeginResponse="${r}" ClientDoneResponse="${d}"`;
  const flagXml = Object.entries(flags).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([n, v]) => `    <SessionFlag N="${escapeXml(n)}" V="${escapeXml(v)}" />`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<Session SID="${sid}" BitFlags="${bitFlags.toString(16)}">\n  <SessionTimers ${timers} />\n  <PipeInfo />\n  <SessionFlags>\n${flagXml}\n  </SessionFlags>\n</Session>\n`;
}

/** One WebSocket frame as bytes: FIN, opcode, length, payload (unmasked; Chromium reports payloads unmasked and decompressed). */
function webSocketFrame(opcode, payload) {
  const n = payload.length; const head = n < 126 ? Buffer.from([0x80 | (opcode & 0x0f), n]) : n < 65536 ? Buffer.from([0x80 | (opcode & 0x0f), 126, n >> 8, n & 0xff]) : Buffer.concat([Buffer.from([0x80 | (opcode & 0x0f), 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, payload]);
}
/** A session's _w.txt in Fiddler's layout: a blank line, then per message its header lines, a blank line, the frame bytes and a line break. */
function fiddlerWebSocketFile(frames) {
  const parts = [Buffer.from('\r\n')];
  frames.forEach((fr, i) => {
    const payload = fr.opcode === 2 ? Buffer.from(String(fr.payload || ''), 'base64') : Buffer.from(String(fr.payload || ''), 'utf8');
    const frame = webSocketFrame(Number(fr.opcode) || 1, payload); const at = fiddlerTime(fr.time_utc);
    parts.push(Buffer.from(`${fr.direction === 'sent' ? 'Request' : 'Response'}-Length: ${frame.length}\r\nID: ${i + 1}\r\nBitFlags: 0\r\nDoneRead: ${at}\r\nBeginSend: ${at}\r\nDoneSend: ${at}\r\n\r\n`), frame, Buffer.from('\r\n'));
  });
  return Buffer.concat(parts);
}
/** HAR times for a WebSocket: wait = opening to the handshake answer, receive = answer to close (0 where not journaled). */
function wsTimes(s) {
  const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };
  const open = ms(s.opened || (s.handshake_request && s.handshake_request.timestamp_utc)); const answered = ms(s.handshake_response && s.handshake_response.timestamp_utc); const closed = ms(s.closed);
  const wait = open !== null && answered !== null ? Math.max(0, answered - open) : 0; const receive = answered !== null && closed !== null ? Math.max(0, closed - answered) : 0;
  return { time: wait + receive, timings: { blocked: -1, dns: -1, connect: -1, send: 0, wait, receive, ssl: -1 } };
}
function escapeXml(value) { return String(value).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]); }

module.exports = { exportTraffic, parseRequestCookies, parseSetCookies };
