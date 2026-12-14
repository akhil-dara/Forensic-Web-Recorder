'use strict';
// Edge cases of the value matcher (no browser; made-up values only):
//  - a short value read forwards inside reversed base64 still counts (only text read backwards is closed to short values);
//  - the far check (past 256 KiB live, past 128 KiB in the case model): wording when a match lies wholly before the mark, a value
//    ending in half a surrogate pair, two whole tails kept, property names as values, a field whose value was replaced, a
//    contenteditable whose label is its own text, a request built just before a keystroke, and a value typed again after Backspace;
//  - multipart images: a multipart type without its boundary, LF-only bodies, an uploaded e-mail holding the text of an image header;
//  - "after a file was chosen": only an image file chosen counts, socket frames and request bodies are told apart, and sized;
//  - gzip members: members before a damaged one kept, at most 1000 read, the decoded size limit held across members.
const assert = require('node:assert'); const zlib = require('zlib');
const { SecretWatch, matchPayload } = require('../app/secret-watch');
const M = require('../lib/case-model'); const { decodeBody, MAX_DECODED } = require('../app/body-decoder');
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64'); const rev = (s) => s.split('').reverse().join('');

// 1. a 4-digit code read forwards inside base64 written backwards is found; the same code read backwards by chance is not
{ const r = { text: 'd=' + rev(b64(JSON.stringify({ pin: '0291', n: 1 }))) }; const m = matchPayload('0291', r); assert.ok(m && m.matched === 4 && /reversed base64/.test(m.encoding) && !/backwards/.test(m.encoding), 'forwards inside reversed base64: ' + JSON.stringify(m));
  assert.equal(matchPayload('0291', { text: JSON.stringify({ w: 1920 }) }), null, 'not the reverse of 1920'); }

// 2. live far check
{ const value = 'Fwr.Glued@Key99'; const head = 'q'.repeat(3000) + ' ' + value.slice(0, 8) + ' ' + 'q'.repeat(262144 - 3000 - 10 - 600); const glued = head + 'zz' + b64(value) + 'zz'; const all = glued + 'q'.repeat(262144 + 5000 - glued.length);
  const m = matchPayload(value, { text: all.slice(0, 262144), far: all.slice(262144 - 1024) }); assert.ok(m && m.encoding === 'base64', 'a match wholly before the mark gives the plain encoding: ' + JSON.stringify(m)); }
{ const hi = String.fromCharCode(0xd83d); const lo = String.fromCharCode(0xde00); const v = 'password' + hi; const w = v + lo; const pad = 'x'.repeat(262144);
  const r = { text: pad, far: pad.slice(262144 - 1024) + 'y'.repeat(4000) + encodeURIComponent(w) }; assert.equal(matchPayload(v, r), null);
  const m = matchPayload(w, r); assert.ok(m && /^URL-encoded, past the first 256 KiB/.test(m.encoding), 'a value completing a surrogate pair is still searched: ' + JSON.stringify(m)); }
{ const SECRET = 'Fwr.TwoTails@Key7'; const w = new SecretWatch(); const n = 9 * 1024 * 1024; const at0 = Date.now();
  const p1 = 'a'.repeat(5000000) + SECRET + 'a'.repeat(n - 5000000 - SECRET.length); const p2 = 'b'.repeat(n);
  w.outgoing({ tabId: 'T1', where: 'in the body', text: p1, url: 'https://far.example/1', refEventId: 'P1', at: at0 }); w.outgoing({ tabId: 'T1', where: 'in the body', text: p2, url: 'https://far.example/2', refEventId: 'P2', at: at0 + 100 });
  const f = w.note('T1', { label: 'Password', value: SECRET, value_hash: 'h' }); assert.ok(f.length === 1 && f[0].ref_event_id === 'P1' && /past the first 256 KiB/.test(f[0].encoding), 'two whole tails are kept: ' + JSON.stringify(f.map((x) => [x.ref_event_id, x.encoding]))); }

// 3. case-model far check
const t0 = Date.parse('2026-12-06T12:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); let seq = 0;
const input = (ms, value, extra) => ({ event_id: 'I' + (++seq), event_sequence: seq, type: 'input', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://form.example/', target: { selector: 'input#f', accessible_name: 'Field' }, field: { id: 'f', type: 'text', sensitive: false, value }, ...(extra || {}) });
const request = (ms, body, id) => ({ event_id: 'Q' + (++seq), event_sequence: seq, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://form.example/', request_id: id || ('q' + seq), method: 'POST', url: 'https://collect.other.test/' + (id || 'x'), has_post_data: true, post_data: body });
const flows = (list) => { const evs = [{ event_id: 'S0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }].concat(list); const m = M.buildCaseModel({ manifest: { case_id: 'F' }, events: evs, artifacts: [] }); return M.deriveDataFlows(m, m.events || evs).flows.filter((r) => r.source.kind === 'typed').map((r) => ({ v: r.source.value, enc: r.encoding })); };
const far = (s) => 'x'.repeat(200 * 1024) + ' ' + s + ' ';
{ const got = flows([input(100, 'constructor'), request(500, far('constructor'))]); assert.ok(got.some((g) => g.v === 'constructor' && /past the first 128 KiB/.test(g.enc)), 'a property name as a value is searched: ' + JSON.stringify(got)); }
{ const got = flows([input(100, 'alice@example.com'), input(200, 'bob@example.org'), request(500, far('alice@example.com'))]); assert.ok(got.some((g) => g.v === 'alice@example.com'), 'a value the field no longer holds, but was not grown past, is searched: ' + JSON.stringify(got)); }
{ const typed = 'international wire transfer'; const list = []; for (let k = 1; k <= typed.length; k++) list.push(input(100 + k * 100, typed.slice(0, k), { target: { selector: 'div.editor', accessible_name: typed.slice(0, k) }, field: { type: 'contenteditable', sensitive: false, value: typed.slice(0, k) } }));
  list.push(request(100 + typed.length * 100 + 2000, far('Welcome to international banking')));
  const got = flows(list); assert.deepEqual(got, [], 'prefixes a contenteditable grew past are not matched in the page text: ' + JSON.stringify(got)); }
{ const typed = 'international wire transfer'; const list = []; for (let k = 1; k <= typed.length; k++) list.push(input(100 + k * 100, typed.slice(0, k)));
  list.push(request(100 + typed.length * 100 + 2000, far('Welcome to international banking'))); assert.deepEqual(flows(list), [], 'nor in an ordinary field'); }
{ const v18 = 'Fwr.Race-Value@123'; const got = flows([input(100, v18), input(1000, v18 + '4'), request(1010, far(v18))]); assert.ok(got.some((g) => g.v === v18), 'a request built just before the next keystroke: ' + JSON.stringify(got)); }
{ const got = flows([input(100, 'Passw0rd1'), input(200, 'Passw0rd12'), input(300, 'Passw0rd1'), request(900, far('Passw0rd1'))]); assert.ok(got.some((g) => g.v === 'Passw0rd1'), 'a value typed again after Backspace: ' + JSON.stringify(got)); }

// 4. multipart images
{ const CRLF = String.fromCharCode(13, 10); const LF = String.fromCharCode(10); const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'); const L = (s) => Buffer.from(s, 'latin1');
  const part = (nl, bd, type, data) => Buffer.concat([L('--' + bd + nl + 'Content-Disposition: form-data; name="f"; filename="x"' + nl + (type ? 'Content-Type: ' + type + nl : '') + nl), data, L(nl + '--' + bd + '--' + nl)]);
  const ev = (id, ct, buf, asText) => ({ event_id: id, event_sequence: 1, type: 'network-request', timestamp_utc: iso(50), tab_id: 'TAB-1', url: 'https://up.example/' + id, method: 'POST', has_post_data: true, request_headers: { 'Content-Type': ct }, request_id: id, ...(asText ? { post_data: buf.toString('latin1') } : { post_data_base64: buf.toString('base64') }) });
  const eml = L('From: a@example.test' + CRLF + 'Content-Type: multipart/related; boundary=x' + CRLF + CRLF + '--x' + CRLF + 'Content-Type: image/png' + CRLF + CRLF + 'iVBORw0KGgo=' + CRLF + '--x--');
  const evs = [{ event_id: 'R0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, ev('noboundary', 'multipart/form-data', part(CRLF, '----WebKitFormBoundary7MA4YWxkTrZu0gW', 'application/octet-stream', png)), ev('lf', 'multipart/form-data; boundary=lfb', part(LF, 'lfb', '', png)), ev('eml', 'multipart/form-data; boundary=e1', part(CRLF, 'e1', 'message/rfc822', eml), true), ev('typed', 'multipart/form-data; boundary=t1', part(CRLF, 't1', 'image/png', png))];
  const got = M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'MP' }, events: evs, artifacts: [] }), evs).page_content_sent.filter((p) => p.kind === 'image').map((p) => [String(p.url).split('/').pop(), p.encoding]);
  const at = (id) => (got.find((g) => g[0] === id) || [])[1];
  assert.ok(/^multipart part typed application\/octet-stream \(request typed multipart\/form-data\)/.test(at('noboundary') || ''), 'a multipart type without a boundary: ' + JSON.stringify(got));
  assert.ok(/^multipart part with no content type of its own/.test(at('lf') || ''), 'an LF-only body: ' + JSON.stringify(got));
  assert.equal(at('typed'), 'multipart part typed image/png'); assert.equal(at('eml'), undefined, 'an uploaded e-mail that mentions an image type is not an image'); }

// 5. "after a file was chosen"
{ const png = Buffer.from('89504e470d0a1a0a0000000d49484452' + '00'.repeat(200), 'hex');
  const ev = (type, ms, extra) => ({ event_id: 'C' + (++seq), event_sequence: seq, type, timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://id.example/', ...extra });
  const frame = (ms) => ev('websocket-frame-sent', ms, { url: 'wss://collector.other.test/s', opcode: 2, payload: png.toString('base64'), payload_length: png.toString('base64').length });
  const post = (ms) => ev('network-request', ms, { url: 'https://up.example/u', method: 'POST', request_id: 'u' + seq, has_post_data: true, request_headers: { 'content-type': 'image/png' }, post_data: png.toString('latin1') });
  const obs = (list) => { const evs = [ev('session-start', 0, {})].concat(list); const m = M.buildCaseModel({ manifest: { case_id: 'U' }, events: evs, artifacts: [] }); return M.deriveObservations(m, m.events || evs).filter((o) => o.id === 'file-upload-sent' || o.id === 'page-content-sent').map((o) => [o.id, o.weight, o.title, o.detail]); };
  const pdf = obs([ev('file-selected', 500, { files: [{ name: 'id-card.pdf', size: 40000, type: 'application/pdf' }] }), frame(600000), frame(600100)]);
  assert.ok(pdf.length === 1 && pdf[0][0] === 'page-content-sent' && pdf[0][1] === 'notable' && /2 socket frames/.test(pdf[0][3]), 'a document chosen does not make later image frames an upload of it: ' + JSON.stringify(pdf));
  const opened = obs([ev('file-chooser-opened', 500, {}), post(900)]); assert.ok(opened.length === 1 && opened[0][0] === 'page-content-sent', 'a chooser opened with nothing chosen: ' + JSON.stringify(opened));
  const img = obs([ev('file-selected', 500, { files: [{ name: 'photo.png', size: 216, type: 'image/png' }] }), post(900), ev('websocket-frame-sent', 950, { url: 'wss://up.example/s', opcode: 2, payload: png.toString('base64'), payload_length: png.toString('base64').length })]);
  assert.equal(img.length, 2, 'a request body and a socket frame are separate lines: ' + JSON.stringify(img)); assert.ok(img.every((o) => o[0] === 'file-upload-sent' && o[1] === 'info'));
  assert.ok(img.some((o) => /^1 request body \(binary upload \(image\/png\)\), /.test(o[3])) && img.some((o) => /^1 socket frame \(binary socket frame\), /.test(o[3])), 'each says what carried it and its size: ' + JSON.stringify(img.map((o) => o[3]))); }

// 6. gzip members
{ const g1 = zlib.gzipSync(Buffer.from(JSON.stringify({ part: 'first member' }))); const g2 = zlib.gzipSync(Buffer.from(JSON.stringify({ part: 'second member' }))); const bad = Buffer.from(g2); bad[bad.length - 6] ^= 0xff;
  const two = decodeBody({ base64: Buffer.concat([g1, g2]).toString('base64') }); assert.ok(two.decoded && two.gzip_members === 2 && two.decoded_text.includes('first member') && two.decoded_text.includes('second member') && !two.bytes_after_stream, JSON.stringify(two));
  const d = decodeBody({ base64: Buffer.concat([g1, bad]).toString('base64') }); assert.ok(d.decoded && d.decoded_text.includes('first member') && !d.decoded_text.includes('second'), 'the member before a damaged one is kept: ' + JSON.stringify(d));
  assert.equal(d.bytes_after_stream, bad.length); assert.ok(/gzip member 2 did not decode/.test(d.decode_note), d.decode_note);
  const tiny = zlib.gzipSync(Buffer.from('a')); const many = Buffer.concat(Array.from({ length: 1500 }, () => tiny)); const t = Date.now(); const m = decodeBody({ base64: many.toString('base64') }); const took = Date.now() - t;
  assert.ok(m.decoded && m.gzip_members === 1000 && m.bytes_after_stream === 500 * tiny.length && /stopped after 1000 gzip members/.test(m.decode_note), JSON.stringify({ members: m.gzip_members, after: m.bytes_after_stream, note: m.decode_note })); assert.ok(took < 3000, 'many members are read quickly: ' + took + ' ms');
  const full = zlib.gzipSync(Buffer.alloc(MAX_DECODED, 97)); const over = decodeBody({ base64: Buffer.concat([full, tiny]).toString('base64') }); assert.ok(over && over.decoded === false && over.decode_error === 'ERR_BUFFER_TOO_LARGE', 'the size limit holds across members: ' + JSON.stringify(over && { decoded: over.decoded, err: over.decode_error })); }

console.log(JSON.stringify({ ok: true, test: 'value matcher edge cases' }));
