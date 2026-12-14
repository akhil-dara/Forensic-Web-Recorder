'use strict';
// Unit checks for app/body-decoder.js, Compressed bytes written one per character in JSON strings (rrweb's packer).
const assert = require('node:assert'); const zlib = require('node:zlib'); const crypto = require('node:crypto');
const { decodeBodies, decodedWhere } = require('../app/body-decoder');
const pack = (o) => zlib.deflateSync(Buffer.from(JSON.stringify(o))).toString('latin1');
const gz = (o) => zlib.gzipSync(Buffer.from(JSON.stringify(o))).toString('latin1');

// a batch: every string is read, in order, each checksum checked; gzip and zlib together are named as such
{ const evs = []; for (let i = 0; i < 40; i++) evs.push(pack({ type: 3, data: { source: 1, i } })); evs.push(gz({ type: 3, data: { source: 5, text: 'last-event-text' } }));
  const d = decodeBodies({ text: JSON.stringify({ sid: 'x', events: evs }) }); assert.equal(d.length, 1, JSON.stringify(d.map((x) => x.found_at)));
  const p = d[0]; assert.equal(p.found_at, 'latin-1 text in JSON strings'); assert.equal(p.parts, 41); assert.equal(p.format, 'gzip and zlib'); assert.equal(p.checksum_verified, true);
  const lines = p.decoded_text.split(String.fromCharCode(10)); assert.equal(lines.length, 41); assert.equal(JSON.parse(lines[0]).data.i, 0); assert.equal(JSON.parse(lines[40]).data.text, 'last-event-text');
  const used = Buffer.concat(evs.map((s) => Buffer.from(s, 'latin1'))); assert.equal(p.compressed_bytes, used.length); assert.equal(p.compressed_sha256, crypto.createHash('sha256').update(used).digest('hex'));
  assert.equal(decodedWhere(p), 'in gzip and zlib-compressed data written one byte per character in 41 JSON strings in the body');
  assert.equal(decodedWhere({ ...p, parts: 1, format: 'zlib', transport: 'websocket' }), 'in zlib-compressed data written one byte per character in a JSON string in a socket frame'); }
// a damaged stream (the checksum fails) is not reported; nor is a string with a character above U+00FF, nor ordinary JSON
{ const good = pack({ type: 2, data: { a: 'kept-part' } }); const bad = Buffer.from(pack({ type: 3, data: { b: 'damaged-part' } }), 'latin1'); bad[bad.length - 1] ^= 0xff;
  const d = decodeBodies({ text: JSON.stringify([good, bad.toString('latin1'), good.slice(0, 20) + String.fromCharCode(0x2603) + good.slice(20)]) });
  assert.equal(d.length, 1); assert.equal(d[0].parts, 1); assert.ok(d[0].decoded_text.includes('kept-part') && !d[0].decoded_text.includes('damaged-part'));
  assert.equal(decodeBodies({ text: JSON.stringify({ user: 'someone', note: 'x'.repeat(60) }) }).length, 0, 'ordinary JSON gives nothing');
  assert.equal(decodeBodies({ text: 'not json at all, just a sentence of some length' }).length, 0, 'text that is not JSON gives nothing'); }
// a WebSocket text frame (textOnly) is read the same way
{ const d = decodeBodies({ text: JSON.stringify([pack({ type: 2, data: { node: 'snapshot' } })]), textOnly: true }); assert.equal(d.length, 1); assert.equal(d[0].parts, 1); }
// binary decoded data keeps its readable strings (runs of 3 or more, read as UTF-8), and findings say so; text keeps its text
{ const parts = []; const put = (s) => { const b = Buffer.from(s, 'utf8'); parts.push(Buffer.from([11, b.length]), b); }; ['HTML', 'BODY', 'DIV', 'x', 'Пароль-текст'].forEach(put); parts.push(Buffer.from([0, 1, 2, 255, 254, 65, 66]));
  const d = decodeBodies({ entries: [{ bytes: zlib.gzipSync(Buffer.concat(parts)).toString('base64') }] }); assert.equal(d.length, 1); const b = d[0];
  assert.equal(b.decoded_is_text, false); assert.equal(b.decoded_strings, true); assert.equal(b.decoded_strings_count, 4); assert.deepEqual(b.decoded_text.split(String.fromCharCode(10)), ['HTML', 'BODY', 'DIV', 'Пароль-текст']);
  assert.equal(decodedWhere(b), 'in readable strings of the gzip-compressed body');
  const tx = decodeBodies({ entries: [{ bytes: zlib.gzipSync(Buffer.from(JSON.stringify({ a: 'plain text in json' }))).toString('base64') }] })[0]; assert.equal(tx.decoded_is_text, true); assert.equal(tx.decoded_strings, undefined); assert.equal(decodedWhere(tx), 'in the gzip-compressed body');
  const none = decodeBodies({ entries: [{ bytes: zlib.gzipSync(Buffer.from([0, 1, 2, 3, 200, 201, 202, 203, 0, 1])).toString('base64') }] })[0]; assert.equal(none.decoded_strings, undefined); assert.equal(none.decoded_text, undefined); }
// The same strings one level in (PostHog session recording, seen on posthog.com: a gzip body whose JSON holds each snapshot's data as a gzip stream written one byte per character)
{ const node = JSON.stringify({ node: { type: 0, childNodes: [{ type: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 2, tagName: 'body', attributes: {}, childNodes: [] }] }] } });
  const inner = zlib.gzipSync(Buffer.from(node)).toString('latin1'); const body = zlib.gzipSync(Buffer.from(JSON.stringify([{ event: '$snapshot', properties: { $snapshot_data: [{ type: 4, data: { href: 'https://site.example/' } }, { type: 2, data: inner, cv: '2024-10' }] } }])));
  const d = decodeBodies({ entries: [{ bytes: body.toString('base64') }] }); assert.equal(d.length, 2, JSON.stringify(d.map((x) => [x.format, x.found_at, x.nested_in])));
  assert.equal(d[0].found_at, 'whole body'); assert.equal(d[1].found_at, 'latin-1 text in JSON strings'); assert.equal(d[1].nested_in, 'gzip'); assert.equal(d[1].parts, 1); assert.ok(d[1].decoded_text.includes('"tagName":"html"'));
  assert.equal(decodedWhere({ ...d[1], transport: 'http' }), 'in gzip-compressed data written one byte per character in a JSON string in the text of the gzip-compressed body');
  assert.equal(decodeBodies({ entries: [{ bytes: zlib.gzipSync(Buffer.from(JSON.stringify({ a: 'plain text in json, long enough' }))).toString('base64') }] }).length, 1, 'a decoded body without such strings gives one part'); }
console.log(JSON.stringify({ ok: true, test: 'body decoder: compressed bytes written one per character in JSON strings; readable strings of binary data' }));
// LZ-UTF8 (the lzutf8 library) as base64 in a text payload: UTF-8 text with back-references (110lllll 0ddddddd, or 111lllll and a two-byte distance). The packer here is a plain greedy one, made for this test; it writes what the format allows.
{ const { lzUtf8 } = require('../app/body-decoder');
  const pack = (text, far) => { const src = Buffer.from(text, 'utf8'); const out = []; let i = 0; while (i < src.length) { let best = 0; let dist = 0; const lead = (src[i] & 0xc0) !== 0x80; if (lead) for (let j = Math.max(0, i - (far ? 32767 : 127)); j < i; j++) { if ((src[j] & 0xc0) === 0x80) continue; let l = 0; while (l < 31 && i + l < src.length && src[j + l] === src[i + l]) l++; while (l > 0 && i + l < src.length && (src[i + l] & 0xc0) === 0x80) l--; if (l > best) { best = l; dist = i - j; } } if (best >= 4) { if (dist < 128) out.push(0xc0 | best, dist); else out.push(0xe0 | best, dist >>> 8, dist & 255); i += best; } else out.push(src[i++]); } return Buffer.from(out); };
  const nodes = []; for (let k = 0; k < 60; k++) nodes.push({ i: k, n: 1, g: ['DIV', 'SPAN', 'SECTION', 'BUTTON', 'LABEL', 'INPUT'][k % 6], a: { class: 'form-row field-' + k, title: 'caf\u00e9 r\u00e9sum\u00e9 ' + k }, c: [{ i: 1000 + k, n: 3, t: 'A line of text shown on the page, number ' + k }] });
  const TEXT = JSON.stringify([{ ts: 1796646708320, t: 'd', a: { c: [{ t: 'a', m: 'mount', n: [{ i: 1, n: 1, g: 'HTML', c: [{ i: 2, n: 1, g: 'HEAD' }, { i: 3, n: 1, g: 'BODY', c: nodes }] }] }] } }]);
  for (const far of [false, true]) { const packed = pack(TEXT, far); assert.ok(packed.length < Buffer.byteLength(TEXT), 'the test packer made back-references'); const r = lzUtf8(packed); assert.ok(r && r.out.toString('utf8') === TEXT && r.pointers >= 8, 'decodes to the text, ' + (far ? 'two-byte distances' : 'one-byte distances'));
    const frame = '42["message",{"topic":"recording-data","payloads":[{"data":{"py":{"others":{"c":"LZUTF8","d":"' + packed.toString('base64') + '"}}}}]}]'; const d = decodeBodies({ text: frame, textOnly: true });
    assert.equal(d.length, 1); assert.equal(d[0].format, 'lz-utf8'); assert.equal(d[0].decoded, true); assert.equal(d[0].found_at, 'base64 text'); assert.equal(d[0].checksum_verified, false); assert.equal(d[0].decoded_text, TEXT); assert.equal(d[0].compressed_bytes, packed.length); assert.match(d[0].note, /no checksum/);
    assert.equal(decodedWhere({ ...d[0], transport: 'websocket' }), 'in base64-encoded lz-utf8-compressed data in a socket frame'); }
  // not LZ-UTF8: plain UTF-8 text, random bytes, a back-reference pointing before the start, a run cut inside a sequence, too few back-references
  assert.equal(lzUtf8(Buffer.from(TEXT, 'utf8')), null, 'plain UTF-8 is not compressed data'); assert.equal(lzUtf8(crypto.randomBytes(4000)), null); assert.equal(lzUtf8(Buffer.concat([Buffer.from('abcdefgh'), Buffer.from([0xc5, 0x7f]), Buffer.from('x'.repeat(40))])), null);
  { const p = pack(TEXT, false); assert.equal(lzUtf8(Buffer.concat([p.subarray(0, 300), Buffer.from([0xc4])])), null, 'cut inside a sequence'); assert.equal(lzUtf8(pack('one short line with one repeat: one short line', false)), null, 'fewer than eight back-references'); }
  let wrong = 0; for (let k = 0; k < 300; k++) { const junk = crypto.randomBytes(60 + k); if (decodeBodies({ text: 'd=' + junk.toString('base64'), textOnly: true }).some((x) => x.format === 'lz-utf8')) wrong++; } assert.equal(wrong, 0, 'random bytes in base64 are not read as LZ-UTF8'); }
console.log(JSON.stringify({ ok: true, test: 'body decoder: LZ-UTF8 in base64' }));
// Gzip as base64, URL-encoded, in a form field after other fields (Plerdy's recording upload, seen on plerdy.com: params=...&video_gz=H4sI...%2B...%2F...). In the body as sent the escapes cut the base64 into hundreds of pieces; the limit on runs tried was shared with the URL-decoded reading and was used up before it
{ const events = []; for (let i = 0; i < 400; i++) events.push({ type: 3, data: { source: 2, type: 1, id: 100 + i, x: (i * 37) % 1000, y: (i * 91) % 700 }, timestamp: 1796674900000 + i * 13 }); const TEXT = JSON.stringify({ p_events_vid: events });
  const b64 = zlib.gzipSync(Buffer.from(TEXT), { level: 1 }).toString('base64'); assert.ok((b64.match(/[+\/]/g) || []).length > 80, 'the base64 holds many + and /: ' + (b64.match(/[+\/]/g) || []).length);
  const body = 'params=' + encodeURIComponent(JSON.stringify({ id_page: 27, site_url: 'www.shop.example', url: 'https://www.shop.example/' })) + '&video_gz=' + encodeURIComponent(b64) + '&id_page=27';
  const d = decodeBodies({ text: body }); const g = d.filter((x) => x.format === 'gzip' && x.decoded); assert.equal(g.length, 1, 'the gzip recording is decoded: ' + JSON.stringify(d.map((x) => [x.format, x.decoded, x.found_at]))); assert.equal(g[0].decoded_text, TEXT); assert.equal(g[0].found_at, 'base64 text'); assert.equal(g[0].url_decoded_first, true); }
console.log(JSON.stringify({ ok: true, test: 'body decoder: URL-encoded base64 gzip in a form field' }));
// Snappy (raw block format). Dynatrace's session replay sends the page tree this way (seen on ulta.com: a line of numbers,
// then a Snappy block that decodes to about 150,000 characters of element names, attributes and text set apart by control characters).
// There is no signature and no checksum, so a block counts only when it decodes to its last byte, to exactly the length it declares,
// with four back-references or more, to text or to data with readable strings.
function snappyPack(buf) { const out = []; let n = buf.length; while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); const table = new Map(); let i = 0; let lit = 0;
  const flush = (end) => { let s = lit; while (s < end) { const len = Math.min(end - s, 65536); if (len <= 60) out.push((len - 1) << 2); else if (len <= 256) out.push(60 << 2, len - 1); else out.push(61 << 2, (len - 1) & 255, (len - 1) >> 8); for (let k = 0; k < len; k++) out.push(buf[s + k]); s += len; } };
  while (i + 4 <= buf.length) { const key = buf.readUInt32LE(i); const prev = table.get(key); table.set(key, i); if (prev !== undefined && i - prev <= 65535) { let len = 4; while (i + len < buf.length && buf[prev + len] === buf[i + len] && len < 64) len++; flush(i); const off = i - prev; if (len <= 11 && off < 2048) out.push(1 | ((len - 4) << 2) | ((off >> 8) << 5), off & 255); else out.push(((len - 1) << 2) | 2, off & 255, off >> 8); i += len; lit = i; } else i++; }
  flush(buf.length); return Buffer.from(out); }
{ const { snappyBlock } = require('../app/body-decoder'); const C = (n) => String.fromCharCode(n); const NAMES = ['html', 'head', 'body', 'div', 'span', 'ul', 'li', 'form', 'label', 'input', 'button', 'section'];
  let tree = '1' + C(2) + 'html' + C(2) + C(6) + 'lang' + C(2) + 'en-US' + C(0x11) + C(0x14) + C(1); for (let i = 0; i < 400; i++) tree += (i + 2) + C(2) + NAMES[i % NAMES.length] + C(2) + C(6) + 'class' + C(2) + 'row row-' + (i % 7) + C(0x11) + (i + 1) + C(1) + (1000 + i) + C(2) + '#text' + C(2) + C(5) + 'Account line ' + i + ' with ordinary page text' + C(0x11) + (i + 2) + C(1);
  const raw = Buffer.from(tree, 'utf8'); const packed = snappyPack(raw); assert.ok(packed.length < raw.length / 2, 'the test packer made back-references'); const r = snappyBlock(packed); assert.ok(r && r.out.equals(raw) && r.copies >= 4, 'the block decodes to the bytes packed');
  const header = Buffer.from('3,1796636171573,1796636171999,7,0,1,6fe4664190660d01,2,153,'); const body = Buffer.concat([header, packed]);
  for (const call of [{ entries: [{ bytes: body.toString('base64') }] }, { base64: body.toString('base64') }]) { const d = decodeBodies(call); assert.equal(d.length, 1, JSON.stringify(d.map((x) => [x.format, x.found_at, x.decoded])));
    assert.equal(d[0].format, 'snappy'); assert.equal(d[0].decoded, true); assert.equal(d[0].found_at, 'after text'); assert.equal(d[0].compressed_offset, header.length); assert.equal(d[0].compressed_bytes, packed.length); assert.equal(d[0].decoded_bytes, raw.length); assert.equal(d[0].checksum_verified, false); assert.match(d[0].note, /no checksum/); assert.ok(d[0].back_references >= 4);
    assert.ok(d[0].decoded_text.includes('Account line 7 with ordinary page text'), 'the page text is in what was decoded'); assert.match(decodedWhere(d[0]), /a snappy-compressed part of the body, after 59 bytes of text$/); }
  const w = decodeBodies({ entries: [{ bytes: packed.toString('base64') }] }); assert.ok(w.length === 1 && w[0].format === 'snappy' && w[0].found_at === 'whole body' && w[0].compressed_offset === undefined, 'a block that is the whole body: ' + JSON.stringify(w.map((x) => [x.format, x.found_at])));
  const none = (buf, why) => assert.ok(!decodeBodies({ entries: [{ bytes: buf.toString('base64') }] }).some((x) => x.format === 'snappy'), why);
  none(body.subarray(0, body.length - 7), 'a block cut short is not decoded'); none(Buffer.concat([body, Buffer.from([0x41])]), 'bytes after the block: not decoded');
  { const wrong = Buffer.from(packed); wrong[0] = wrong[0] ^ 1; none(Buffer.concat([header, wrong]), 'a declared length the data does not reach or passes: not decoded'); }
  none(Buffer.from(tree, 'utf8'), 'the text itself is not a block'); none(Buffer.concat([header, snappyPack(Buffer.from('one short line with one repeat: one short line, and no more than that here'))]), 'fewer than four back-references');
  let hit = 0; for (let k = 0; k < 400; k++) { const junk = crypto.randomBytes(40 + k * 3); if (decodeBodies({ entries: [{ bytes: Buffer.concat([k % 2 ? header : Buffer.alloc(0), junk]).toString('base64') }] }).some((x) => x.format === 'snappy')) hit++; } assert.equal(hit, 0, 'random bytes are not read as Snappy');
  assert.equal(snappyBlock(Buffer.from([0x05, 0x00, 0x41, 0x0a, 0xff, 0xff])), null, 'a back-reference before the start of the output'); }
console.log(JSON.stringify({ ok: true, test: 'body decoder: a Snappy block after a line of text, as a whole body, and what is not one' }));

// Raw deflate inside base64, with or without URL-encoding around it. A large retailer's home page (10 Dec 2026) posted,
// from a worker, a "clickstream" body that was encodeURIComponent(base64(deflate-raw(JSON))): 169,470 characters that inflate to
// 969,230 bytes holding the page's whole HTML and the document's cookie string. The decoder read base64 runs as gzip, zlib, LZ-UTF8
// and LZ-string, and raw deflate only as a whole binary body, so this body was not read and nothing was told. Raw deflate has no
// header and no checksum: a base64 run counts only when its bytes inflate to their very last byte, to readable text longer than
// the run, and the part says no checksum was checked.
{ const zlib2 = require('node:zlib'); const crypto2 = require('node:crypto'); const { decodeBodies: dec } = require('../app/body-decoder');
  const html = '<html lang="en"><head><meta charset="UTF-8"><title>Garden tools</title></head><body>' + Array.from({ length: 60 }, (_, i) => '<div class="row"><a href="/p/' + i + '">Product number ' + i + ' with its name and price</a></div>').join('') + '</body></html>';
  const json = JSON.stringify([{ userId: 'u-1', pageURL: 'https://shop.example/', events: [{ type: 'pageview', data: { cookie: 'sid=abc; seen=1' } }, { type: 'nodes', data: { nodes: [{ hash: 'h1', text: html }] } }] }]);
  const b64raw = zlib2.deflateRawSync(Buffer.from(json)).toString('base64'); const sent = encodeURIComponent(b64raw); assert.ok(/%2B|%2F|%3D/.test(sent), 'the fixture has escaped base64 characters');
  for (const [label, body, urlFirst] of [['URL-encoded base64 of raw deflate, the whole body', sent, true], ['base64 of raw deflate, the whole body', b64raw, undefined], ['a form field', 'v=2&data=' + sent + '&t=1', true], ['a JSON string', JSON.stringify({ d: b64raw, n: 1 }), undefined]]) {
    const r = dec({ text: body }); const p = r.find((x) => x.format === 'deflate-raw'); assert.ok(p, label + ': decoded: ' + JSON.stringify(r.map((x) => [x.format, x.found_at])));
    assert.equal(p.found_at, 'base64 text'); assert.equal(p.bytes_source, 'base64-text-in-payload'); assert.equal(p.checksum_verified, false); assert.match(p.note, /no checksum/); assert.equal(p.url_decoded_first, urlFirst, label); assert.equal(p.decoded, true); assert.equal(p.decoded_is_text, true);
    assert.ok(p.decoded_text.includes(JSON.stringify('<html lang="en">').slice(1, -1)) && p.decoded_text.includes('Product number 59 with its name and price') && p.decoded_text.includes('sid=abc; seen=1'), label + ': the page markup and the cookie string are read'); assert.equal(p.decoded_bytes, Buffer.byteLength(json)); }
  // what is not one
  const none2 = (body, why) => assert.ok(!dec({ text: body }).some((x) => x.format === 'deflate-raw'), why);
  none2(Buffer.concat([zlib2.deflateRawSync(Buffer.from(json)), Buffer.from('trailing bytes after the stream')]).toString('base64'), 'bytes after the end of the stream: not counted');
  none2(Buffer.from(json).toString('base64'), 'base64 of plain text is not raw deflate');
  none2(zlib2.deflateRawSync(crypto2.randomBytes(600)).toString('base64'), 'a stream that inflates to bytes that are not text: not counted');
  none2(zlib2.deflateRawSync(Buffer.from('short')).toString('base64'), 'a short run is left alone');
  let hit2 = 0; for (let k = 0; k < 600; k++) { if (dec({ text: crypto2.randomBytes(48 + k * 2).toString('base64') }).some((x) => x.format === 'deflate-raw')) hit2++; } assert.equal(hit2, 0, 'random bytes in base64 are not read as raw deflate');
  // a gzip run is still told as gzip, with its checksum
  const gz = dec({ text: JSON.stringify({ d: zlib2.gzipSync(Buffer.from(json)).toString('base64') }) }); assert.ok(gz.some((x) => x.format === 'gzip' && x.checksum_verified === true) && !gz.some((x) => x.format === 'deflate-raw'));
}
console.log(JSON.stringify({ ok: true, test: 'body decoder: raw deflate inside base64, URL-encoded or not' }));
