'use strict';
// Outgoing bodies that a page compressed before sending (session-replay scripts send gzip or zlib; CompressionStream makes it
// one line). The journal keeps the request as the browser reported it; this module decompresses a copy so what was inside can be
// read and matched. Only the exact bytes are decoded: the request's postDataEntries (base64 from the browser), or the body text
// when every character is a single byte (the browser's representation of a binary body). gzip and zlib carry checksums, so a
// body that decodes is the body that was sent. Pure logic, no Electron.
//
// decodeBodies() also finds three shapes session-replay scripts use (each reported with where it was found):
//   - a gzip or zlib stream that starts after lines of text (an envelope: JSON header lines, then the compressed recording);
//   - a raw deflate stream (CompressionStream('deflate-raw')): no header and no checksum, so it is decoded only from the exact
//     bytes, only when the stream ends exactly at the end of the body and inflates to readable text, and the event says no
//     checksum was checked;
//   - base64 text in a text body or text frame that decodes to gzip or zlib (btoa of the compressed bytes inside JSON), or to a raw
//     deflate stream that ends exactly at its last byte and inflates to readable text (no checksum, and the event says so), or that is
//     LZ-string output (compressToBase64 / compressToEncodedURIComponent), counted only when it round-trips (app/lz-string.js);
//   - LZ-string's UTF-16 forms (compressToUTF16, compress) as a whole text body or frame, or as a string in a JSON one; also
//     counted only when they round-trip.

const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { verifiedLz, verifiedLz16 } = require('./lz-string');

const BODY_DECODER_VERSION = '1';
const MAX_DECODED = 8 * 1024 * 1024;   // decompressed size beyond which decoding stops (the event says so)
const MAX_TEXT = 1024 * 1024;          // decoded text kept in the journal event

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** The body's exact bytes, or null when they cannot be known. */
function bodyBytes(entries, text) {
  if (Array.isArray(entries) && entries.length && entries.every((e) => e && typeof e.bytes === 'string')) {
    try { return { buf: Buffer.concat(entries.map((e) => Buffer.from(e.bytes, 'base64'))), source: 'post-data-entries' }; } catch (_) { return null; }
  }
  if (typeof text === 'string' && text.length && !/[^\x00-\xff]/.test(text)) return { buf: Buffer.from(text, 'latin1'), source: 'body-text-as-bytes' };
  return null;
}

function formatOf(buf) {
  if (buf.length < 10) return null;
  if (buf[0] === 0x1f && buf[1] === 0x8b && buf[2] === 0x08) return 'gzip';
  if (buf[0] === 0x78 && ((buf[0] << 8) | buf[1]) % 31 === 0 && !(buf[1] & 0x20)) return 'zlib'; // 0x78: deflate with the 32 KiB window every common encoder uses; no preset dictionary
  return null;
}

function readable(text) {
  const sample = text.slice(0, 4096); if (!sample) return false; let ok = 0;
  for (const ch of sample) { const c = ch.codePointAt(0); if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127 && c !== 0xfffd)) ok += 1; }
  return ok / [...sample].length >= 0.9;
}

/**
 * Decode a compressed body. Returns null when the bytes are unknown or not gzip/zlib; otherwise the facts, and the decoded text
 * when it is readable. A body whose exact bytes came from the browser but failed to decode is reported with the error; one read
 * from text is not (its bytes may not be the bytes sent).
 */
function decodeBody({ entries, text, base64 } = {}) {
  let b = null;
  if (typeof base64 === 'string') { try { b = { buf: Buffer.from(base64, 'base64'), source: 'frame-payload-base64' }; } catch (_) { b = null; } }
  else b = bodyBytes(entries, text);
  if (!b) return null;
  const format = formatOf(b.buf); if (!format) return null;
  const facts = { format, bytes_source: b.source, compressed_bytes: b.buf.length, compressed_sha256: sha256(b.buf), decoder_version: BODY_DECODER_VERSION };
  let out; let after = 0; let mf = {};
  try { const r = inflateWith(format, b.buf); out = r.out; after = b.buf.length - r.consumed; mf = memberFacts(r); }
  catch (error) {
    // a zlib header is two bytes, so text can begin with one by chance; only gzip (three fixed bytes) read from exact bytes is reported as failing
    if (b.source === 'body-text-as-bytes' || (format !== 'gzip' && error.code !== 'ERR_BUFFER_TOO_LARGE')) return null;
    return { ...facts, decoded: false, decode_error: String(error.code || error.message || 'error').slice(0, 80), note: error.code === 'ERR_BUFFER_TOO_LARGE' ? `Decoding stopped at ${MAX_DECODED} bytes.` : undefined };
  }
  lastWholeOut = out; // for decodeBodies, which reads the decoded text once more
  return { ...facts, ...decodedFacts(out), ...mf, bytes_after_stream: after > 0 ? after : undefined };
}
let lastWholeOut = null;

const MAX_FOUND = 4;           // decoded parts reported per body or frame
const MAX_EMBEDDED_TRIES = 8;  // line starts tried as the start of a compressed stream
const MAX_B64_RUNS = 40;       // base64 runs tried in a text body
const MAX_BYTE_STRINGS = 200;  // JSON strings of compressed bytes (one per character) read in one body or frame
const MIN_STRING = 3;          // shortest readable string kept from binary decoded data (element names such as DIV are three)

// gzip read member by member: how many members, and why reading stopped before the end when it did
function memberFacts(r) { return { gzip_members: r.members > 1 ? r.members : undefined, decode_note: r.stopped ? r.stopped + "; the members before it are decoded, and the bytes from there on are counted as after the stream" : undefined }; }
function inflateWith(format, buf) {
  const opts = { maxOutputLength: MAX_DECODED, info: true };
  if (format === 'gzip') return gunzipMembers(buf);
  const r = format === 'zlib' ? zlib.inflateSync(buf, opts) : zlib.inflateRawSync(buf, opts);
  return { out: r.buffer, consumed: r.engine.bytesWritten };
}
// Gzip followed by other bytes. Node's gunzip reads bytes after a gzip stream as a further member and refuses them unless
// they are zeros, and a gzip stream inside a body is usually followed by something: a multipart body's closing boundary, a newline.
// gzip is therefore read here member by member: each header (with the optional fields its flags announce), its deflate data
// inflated, and its 8-byte trailer checked (CRC-32 and length of what was decoded), so a part that decodes is still the data sent;
// reading stops at the first bytes that do not start another member, and consumed says where. One pass: nothing is decoded twice
// and every member is read, not only the first.
// After A member after the first that fails to decode (not the size limit) ends the reading there, and the
// members before it are kept, the failed one and what follows counted as bytes after the stream; each member's output is copied (the
// engine's output is a slice of a larger buffer); at most MAX_GZIP_MEMBERS are read; and the MAX_DECODED limit holds across members.
const MAX_GZIP_MEMBERS = 1000;
function gunzipMembers(buf) {
  const outs = []; let pos = 0; let total = 0; let stopped = null;
  while (pos + 18 <= buf.length && buf[pos] === 0x1f && buf[pos + 1] === 0x8b && buf[pos + 2] === 8) {
    if (outs.length >= MAX_GZIP_MEMBERS) { stopped = `reading stopped after ${MAX_GZIP_MEMBERS} gzip members`; break; }
    let r;
    try { r = gunzipMemberAt(buf, pos, MAX_DECODED - total); }
    catch (error) { if (!outs.length || error.code === 'ERR_BUFFER_TOO_LARGE') throw error; stopped = `gzip member ${outs.length + 1} did not decode (${String(error.code || error.message || 'error').slice(0, 60)})`; break; }
    outs.push(r.out); total += r.out.length; pos = r.end;
  }
  if (!outs.length) throw new Error('not a gzip stream');
  return { out: outs.length === 1 ? outs[0] : Buffer.concat(outs, total), consumed: pos, members: outs.length, stopped };
}
function gunzipMemberAt(buf, start, room) {
  const flg = buf[start + 3]; let pos = start + 10;
  if (flg & 4) { if (pos + 2 > buf.length) throw new Error('gzip header cut short'); pos += 2 + (buf[pos] | (buf[pos + 1] << 8)); }
  if (flg & 8) { while (pos < buf.length && buf[pos] !== 0) pos++; pos++; }
  if (flg & 16) { while (pos < buf.length && buf[pos] !== 0) pos++; pos++; }
  if (flg & 2) pos += 2;
  if (pos >= buf.length) throw new Error('gzip header cut short');
  const r = zlib.inflateRawSync(buf.subarray(pos), { maxOutputLength: Math.max(1, room), info: true }); const used = r.engine.bytesWritten; const end = pos + used + 8;
  if (room <= 0 && r.buffer.length > 0) { const e = new Error(`decoded size beyond ${MAX_DECODED} bytes`); e.code = 'ERR_BUFFER_TOO_LARGE'; throw e; }
  if (end > buf.length) throw new Error('gzip trailer missing');
  if (buf.readUInt32LE(pos + used) !== crc32(r.buffer) || buf.readUInt32LE(pos + used + 4) !== (r.buffer.length >>> 0)) throw new Error('gzip checksum does not match');
  return { out: Buffer.from(r.buffer), end };
}
function crc32(b) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(b) >>> 0;
  let crc = 0xffffffff; for (let i = 0; i < b.length; i++) { let c = (crc ^ b[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function decodedFacts(out) {
  const decodedText = out.toString('utf8'); const isText = readable(decodedText);
  if (isText) return { decoded: true, decoded_bytes: out.length, decoded_sha256: sha256(out), decoded_is_text: true, decoded_text: decodedText.slice(0, MAX_TEXT), decoded_text_truncated: decodedText.length > MAX_TEXT, _full_text: decodedText.length > MAX_TEXT ? decodedText : undefined };
  // Binary data (a session-replay script's own message format, as OpenReplay's on openreplay.com: the page's element
  // names, attributes and text as length-prefixed strings) keeps its readable strings, one per line, as the strings tool lists
  // them, so typed text and page content inside it can still be found. decoded_strings says that decoded_text holds these.
  const runs = readableStrings(decodedText); if (!runs.list.length) return { decoded: true, decoded_bytes: out.length, decoded_sha256: sha256(out), decoded_is_text: false };
  return { decoded: true, decoded_bytes: out.length, decoded_sha256: sha256(out), decoded_is_text: false, decoded_strings: true, decoded_strings_count: runs.list.length, decoded_text: runs.list.join(String.fromCharCode(10)), decoded_text_truncated: runs.truncated };
}
/** Runs of MIN_STRING or more readable characters (the bytes read as UTF-8; control characters, C1 controls and bytes that are not
 *  UTF-8 end a run), up to MAX_TEXT characters in all. */
function readableStrings(text) {
  const list = []; let cur = ''; let total = 0; let truncated = false;
  const end = () => { if (cur.length >= MIN_STRING) { if (total + cur.length + 1 > MAX_TEXT) { truncated = true; return false; } list.push(cur); total += cur.length + 1; } cur = ''; return true; };
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c < 32 || c === 127 || (c >= 0x80 && c < 0xa0) || c === 0xfffd) { if (!end()) break; } else cur += text[i]; }
  if (!truncated) end();
  return { list, truncated };
}

/**
 * Every compressed part of an outgoing body or frame that decodes: the whole body (as decodeBody), a stream after lines of text,
 * a raw deflate body, and base64 text that decodes to gzip or zlib. Each result says where it was found. A part that fails to
 * decode is reported only as decodeBody reports it (a whole body from exact bytes); the other shapes count only when they decode.
 * textOnly: the payload is text (a text frame), so only base64 inside it is looked at.
 */
/** Compressed bytes written one per character in the strings of a JSON text (see below): the decoded part, or null. */
function byteStringsPart(text) {
  const found = [];
  if (typeof text === 'string' && text.length >= 24 && found.length < 1) {
    const lead = text.trimStart().charAt(0);
    if (lead === '[' || lead === '{' || lead === '"') {
      let parsed; try { parsed = JSON.parse(text); } catch (_) { parsed = undefined; }
      if (parsed !== undefined) {
        const bins = []; const byteString = (s) => { if (s.length < 12) return false; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return false; return true; };
        (function walk(o, d) { if (d > 6 || bins.length >= MAX_BYTE_STRINGS) return; if (typeof o === 'string') { if (byteString(o) && formatOf(Buffer.from(o.slice(0, 16), 'latin1'))) bins.push(o); } else if (o && typeof o === 'object') { const ks = Object.keys(o); for (let i = 0; i < ks.length && i < 2000; i++) walk(o[ks[i]], d + 1); } })(parsed, 0);
        const outs = []; const used = []; const formats = new Set(); let total = 0;
        for (const s of bins) {
          const buf = Buffer.from(s, 'latin1'); const format = formatOf(buf);
          try { const r = inflateWith(format, buf); outs.push(r.out); used.push(buf.subarray(0, r.consumed)); formats.add(format); total += r.out.length; } catch (_) { /* starts like gzip or zlib but is not */ }
          if (total > MAX_DECODED) break;
        }
        if (outs.length) {
          const parts = []; outs.forEach((o, i) => { if (i) parts.push(Buffer.from([10])); parts.push(o); }); const joined = Buffer.concat(parts);
          found.push({ format: formats.size === 1 ? [...formats][0] : 'gzip and zlib', bytes_source: 'latin-1-text-in-json-strings', in_json_string: true, parts: outs.length, compressed_bytes: used.reduce((n, b) => n + b.length, 0), compressed_sha256: sha256(Buffer.concat(used)), decoder_version: BODY_DECODER_VERSION, ...decodedFacts(joined), found_at: 'latin-1 text in JSON strings', checksum_verified: true, note: 'These JSON strings hold compressed bytes written one per character, as rrweb’s packer writes session-replay events. Each was decoded and its checksum checked; the decoded parts are joined with line breaks, in order. compressed_sha256 is of their compressed bytes in that order.' });
        }
      }
    }
  }
  return found[0] || null;
}
/** Text written two bytes per character (UTF-16, as JavaScript holds a string; a script can send new Uint16Array of its
 *  character codes as the body). Read when nine in ten of the high bytes are zero, in either byte order, and the text is readable. */
function utf16Text(buf) {
  if (!buf || buf.length < 16 || buf.length % 2) return null; const n = Math.min(buf.length, 8192); let lo = 0, hi = 0;
  for (let i = 0; i < n; i += 2) { if (buf[i] === 0) lo += 1; if (buf[i + 1] === 0) hi += 1; }
  const pairs = n / 2; const order = hi >= pairs * 0.9 && lo < pairs * 0.1 ? 'le' : lo >= pairs * 0.9 && hi < pairs * 0.1 ? 'be' : null; if (!order) return null;
  const b = Buffer.from(buf.subarray(0, MAX_DECODED * 2)); if (order === 'be') b.swap16(); const t = b.toString('utf16le');
  return readable(t) ? { order, text: t } : null;
}
function decodeBodies({ entries, text, base64, textOnly } = {}) {
  const found = []; let wholeOut = null;
  let b = null;
  if (!textOnly) { if (typeof base64 === 'string') { try { b = { buf: Buffer.from(base64, 'base64'), source: 'frame-payload-base64' }; } catch (_) { b = null; } } else b = bodyBytes(entries, text); }
  if (b) {
    lastWholeOut = null; const whole = decodeBody(typeof base64 === 'string' ? { base64 } : { entries, text }); wholeOut = whole && whole.decoded ? lastWholeOut : null; lastWholeOut = null;
    if (whole) found.push({ ...whole, found_at: 'whole body', checksum_verified: whole.decoded ? true : undefined });
    const exact = b.source !== 'body-text-as-bytes';
    if (!whole && exact && b.buf.length >= 10 && !readable(b.buf.toString('utf8'))) {
      try {
        const r = inflateWith('deflate-raw', b.buf); const f = decodedFacts(r.out);
        if (r.consumed === b.buf.length && f.decoded_is_text && r.out.length >= 16) found.push({ format: 'deflate-raw', bytes_source: b.source, compressed_bytes: b.buf.length, compressed_sha256: sha256(b.buf), decoder_version: BODY_DECODER_VERSION, ...f, found_at: 'whole body', checksum_verified: false, note: 'Raw deflate carries no checksum. These exact bytes inflate, to their last byte, to the text shown; that is all that was checked.' });
      } catch (_) { /* not raw deflate */ }
    }
    if (!whole && exact && !found.length) { // A Snappy block, the whole body or all of it after a short line of text
      const sn = snappyIn(b.buf); const f = sn ? decodedFacts(sn.out) : null;
      if (f && (f.decoded_is_text || f.decoded_strings)) found.push({ format: 'snappy', bytes_source: b.source, compressed_offset: sn.at || undefined, compressed_bytes: b.buf.length - sn.at, compressed_sha256: sha256(b.buf.subarray(sn.at)), decoder_version: BODY_DECODER_VERSION, ...f, found_at: sn.at ? 'after text' : 'whole body', checksum_verified: false, back_references: sn.copies, note: 'Snappy carries no signature and no checksum. These exact bytes decode as a Snappy block, to their last byte, to exactly the length the block declares; that is all that was checked.' });
    }
    if (!whole && exact && !found.length) { const u = utf16Text(b.buf); if (u) found.push({ format: 'utf-16' + u.order, bytes_source: b.source, decoder_version: BODY_DECODER_VERSION, decoded: true, decoded_bytes: b.buf.length, decoded_sha256: sha256(b.buf), decoded_is_text: true, decoded_text: u.text.slice(0, MAX_TEXT), decoded_text_truncated: u.text.length > MAX_TEXT, found_at: 'whole body', checksum_verified: false, note: 'The body is text written two bytes per character (UTF-16' + (u.order === 'be' ? ', high byte first' : '') + '), as JavaScript holds a string; read as such. Nothing was decompressed.' }); }
    if (!whole && !found.some((x) => x.format === 'snappy')) {
      let tries = 0;
      for (let i = b.buf.indexOf(0x0a); i >= 0 && i < b.buf.length - 10 && tries < MAX_EMBEDDED_TRIES && found.length < MAX_FOUND; i = b.buf.indexOf(0x0a, i + 1)) {
        const at = i + 1; const part = b.buf.subarray(at); const format = formatOf(part); if (!format) continue; tries += 1;
        if (!readable(b.buf.subarray(0, at).toString('utf8'))) continue; // the bytes before it are lines of text, as in an envelope
        try {
          const r = inflateWith(format, part); const used = part.subarray(0, r.consumed);
          found.push({ format, bytes_source: b.source, compressed_offset: at, compressed_bytes: used.length, compressed_sha256: sha256(used), decoder_version: BODY_DECODER_VERSION, ...decodedFacts(r.out), ...memberFacts(r), found_at: 'after text', checksum_verified: true, bytes_after_stream: part.length - r.consumed > 0 ? part.length - r.consumed : undefined });
          i = at + r.consumed - 1;
        } catch (_) { /* a header by chance, or damaged: not reported */ }
      }
    }
  }
  if (typeof text === 'string' && text.length >= 24 && found.length < MAX_FOUND && (textOnly || !b || b.source === 'body-text-as-bytes' || !found.length)) {
    // the text as sent, and once URL-decoded when it holds %XX escapes (a form body: data=<base64>, where + / = arrive escaped)
    const views = [[text, false]]; if (/%[0-9A-Fa-f]{2}/.test(text)) { try { views.push([decodeURIComponent(text.replace(/\+/g, ' ')), true]); } catch (_) { /* not URL-encoded as a whole */ } }
    const seenRuns = new Set();
    for (const [view, urlDecoded] of views) { let n = 0; /* The limit on runs tried is per reading. In a form body the escapes (%2B, %2F) cut a long base64 value into hundreds of pieces, and those used up a limit shared with the URL-decoded reading, where the value is whole (Plerdy's recording upload) */
      for (const m of view.matchAll(/[A-Za-z0-9+/$_-]{24,}={0,3}/g)) {
        if (++n > MAX_B64_RUNS || found.length >= MAX_FOUND) break;
        const run = m[0]; if (seenRuns.has(run)) continue; seenRuns.add(run);
        const where = { base64_offset: m.index, base64_length: run.length, url_decoded_first: urlDecoded || undefined };
        let buf = null; if (!run.includes('$')) { try { buf = Buffer.from(run.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); } catch (_) { buf = null; } }
        const format = buf && formatOf(buf);
        if (format) {
          try {
            const r = inflateWith(format, buf); const used = buf.subarray(0, r.consumed);
            found.push({ format, bytes_source: 'base64-text-in-payload', ...where, compressed_bytes: used.length, compressed_sha256: sha256(used), decoder_version: BODY_DECODER_VERSION, ...decodedFacts(r.out), ...memberFacts(r), found_at: 'base64 text', checksum_verified: true, bytes_after_stream: buf.length - r.consumed > 0 ? buf.length - r.consumed : undefined });
          } catch (_) { /* base64 that only looks like gzip or zlib */ }
          continue;
        }
        // Raw deflate in base64 (a retailer's clickstream: encodeURIComponent(btoa(deflate-raw(JSON))), holding the page's whole HTML and the cookie string).
        // No header and no checksum, so the same rule as for a whole binary body: the bytes inflate to their very last byte, to readable text longer than the run.
        if (buf && buf.length >= 48 && !run.includes('$')) { let rd = null; try { const r = inflateWith('deflate-raw', buf); if (r.consumed === buf.length && r.out.length >= 64 && r.out.length > buf.length) { const f = decodedFacts(r.out); if (f.decoded_is_text) rd = f; } } catch (_) { rd = null; }
          if (rd) { found.push({ format: 'deflate-raw', bytes_source: 'base64-text-in-payload', ...where, compressed_bytes: buf.length, compressed_sha256: sha256(buf), decoder_version: BODY_DECODER_VERSION, ...rd, found_at: 'base64 text', checksum_verified: false, note: 'Raw deflate carries no checksum. The bytes this base64 text stands for inflate, to their last byte, to the text shown; that is all that was checked.' }); continue; } }
        // LZ-UTF8
        if (buf && buf.length >= 24) { const lu = lzUtf8(buf); if (lu) { const f = decodedFacts(lu.out); if (f.decoded_is_text) { found.push({ format: 'lz-utf8', bytes_source: 'base64-text-in-payload', ...where, compressed_bytes: buf.length, compressed_sha256: sha256(buf), decoder_version: BODY_DECODER_VERSION, ...f, found_at: 'base64 text', checksum_verified: false, back_references: lu.pointers, note: 'LZ-UTF8 carries no checksum. These bytes are not UTF-8 text as they stand; read by the rules of LZ-UTF8 (' + lu.pointers + ' back-references, each pointing inside what was already decoded) they give valid UTF-8 text, shown here. That is all that was checked.' }); continue; } } }
        // LZ-string has no checksum: a run counts only when compressing its decoded text again gives back exactly the run
        const lz = verifiedLz(run); if (!lz) continue;
        const out = Buffer.from(lz.text, 'utf8'); const f = decodedFacts(out); if (!f.decoded_is_text || lz.text.length < 8) continue;
        found.push({ format: 'lz-string', lz_alphabet: lz.alphabet, bytes_source: 'base64-text-in-payload', ...where, compressed_bytes: run.length, compressed_sha256: sha256(Buffer.from(run, 'latin1')), decoder_version: BODY_DECODER_VERSION, ...f, found_at: 'base64 text', checksum_verified: false, note: 'LZ-string carries no checksum. Compressing the decoded text again with LZ-string gives back exactly these characters; that is what was checked.' });
      }
    }
    // LZ-string's UTF-16 forms: mostly characters above U+007F. The text as a whole, and each long string of a JSON text.
    const cands = []; const wide = (s) => { let hi = 0; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) hi += 1; return hi / s.length >= 0.3; };
    if (wide(text)) cands.push([text, undefined]);
    if (/^\s*[[{]/.test(text)) { try { let n16 = 0; (function walk(o, d) { if (d > 6 || n16 > 50) return; if (typeof o === 'string') { if (o.length >= 12 && wide(o)) { n16 += 1; cands.push([o, true]); } } else if (o && typeof o === 'object') for (const k of Object.keys(o).slice(0, 200)) walk(o[k], d + 1); })(JSON.parse(text), 0); } catch (_) { /* not JSON */ } }
    for (const [s, inJson] of cands) {
      if (found.length >= MAX_FOUND) break; const lz = verifiedLz16(s); if (!lz) continue;
      const out = Buffer.from(lz.text, 'utf8'); const f = decodedFacts(out); if (!f.decoded_is_text || lz.text.length < 8) continue;
      found.push({ format: 'lz-string', lz_alphabet: lz.alphabet, bytes_source: 'utf-16-text-in-payload', in_json_string: inJson, compressed_bytes: s.length * 2, compressed_sha256: sha256(Buffer.from(s, 'utf16le')), decoder_version: BODY_DECODER_VERSION, ...f, found_at: 'utf-16 text', checksum_verified: false, note: 'LZ-string carries no checksum. Compressing the decoded text again with LZ-string gives back exactly these characters; that is what was checked.' });
    }
  }
  // Compressed bytes written one per character (U+0000 to U+00FF) in JSON strings. rrweb's packer (@rrweb/packer:
  // strFromU8(zlibSync(strToU8(JSON.stringify(event))), true), from fflate) packs each session-replay event this way, and a batch
  // is sent as JSON holding those strings. Every such string that starts like gzip or zlib is decoded (both carry a checksum, so a
  // string that decodes is the data that was packed); together they are one decoded part, joined with line breaks in order, with
  // their number in parts. A batch can hold many events and the typed text can be in any of them, so all are read (up to
  // MAX_BYTE_STRINGS strings and MAX_DECODED bytes in all), not only the first few.
  if (found.length < MAX_FOUND) { const bs = byteStringsPart(text); if (bs) found.push(bs); }
  // The same one level in. PostHog's session recording sends a gzip body whose JSON holds each rrweb snapshot's data as a gzip
  // stream written one byte per character (seen on posthog.com, sent as the page was left): the text decoded from the whole body is
  // read for such strings too, and the part says it lay inside the compressed body.
  if (wholeOut && found.length < MAX_FOUND && found[0] && found[0].decoded_is_text) { let inner = null; try { inner = byteStringsPart(wholeOut.toString('utf8')); } catch (_) { inner = null; } if (inner) found.push({ ...inner, nested_in: found[0].format }); }
  return found;
}

/**
 * LZ-UTF8 (the lzutf8 library; Lucky Orange's recorder sends its recording data this way, as base64 in a socket frame, seen
 * on luckyorange.com). The compressed form is the UTF-8 text itself with back-references put in: a byte 110lllll followed by a byte
 * 0ddddddd (copy l bytes from d bytes back), or 111lllll followed by two bytes (a distance up to 32,767). In UTF-8 a lead byte is
 * always followed by a continuation byte (10xxxxxx), so the two cannot be confused. There is no header and no checksum, so a run
 * counts only when: it is not valid UTF-8 as it stands, it holds eight back-references or more, every one points inside what was
 * already decoded, the result is valid UTF-8, and it is longer than the run. Returns { out, pointers } or null.
 */
// whether bytes are valid UTF-8 (this ran for every base64 run of every payload through a new TextDecoder each time, a tenth of the recorder's thread on a busy page)
const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });
const isUtf8 = typeof require('node:buffer').isUtf8 === 'function' ? require('node:buffer').isUtf8 : (b) => { try { UTF8_STRICT.decode(b); return true; } catch (_) { return false; } };
function lzUtf8(buf) {
  if (!buf || buf.length < 24 || buf.length > MAX_DECODED) return null;
  if (isUtf8(buf)) return null; // plain UTF-8 text is not compressed data
  let out = Buffer.allocUnsafe(Math.min(MAX_DECODED, Math.max(1024, buf.length * 4))); let n = 0; let pointers = 0;
  const room = (need) => { if (n + need <= out.length) return true; if (n + need > MAX_DECODED) return false; const bigger = Buffer.allocUnsafe(Math.min(MAX_DECODED, Math.max(out.length * 2, n + need))); out.copy(bigger, 0, 0, n); out = bigger; return true; };
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b >>> 6 !== 3) { if (!room(1)) return null; out[n++] = b; continue; }
    const id = b >>> 5; if (i === buf.length - 1 || (i === buf.length - 2 && id === 7)) return null; // cut off inside a sequence
    if (buf[i + 1] >>> 7 === 1) { if (!room(1)) return null; out[n++] = b; continue; } // a UTF-8 lead byte: its continuation follows
    const len = b & 31; let dist; if (id === 6) { dist = buf[i + 1]; i += 1; } else { dist = (buf[i + 1] << 8) | buf[i + 2]; i += 2; }
    const at = n - dist; if (dist === 0 || at < 0 || len === 0 || !room(len)) return null;
    for (let k = 0; k < len; k++) out[n++] = out[at + k]; pointers += 1;
  }
  if (pointers < 8 || n <= buf.length) return null; const res = out.subarray(0, n);
  if (!isUtf8(res)) return null;
  return { out: Buffer.from(res), pointers };
}

/**
 * Snappy, raw block format (Dynatrace's session replay sends the page tree this way, seen on ulta.com: a line of numbers,
 * then a block that decodes to about 150,000 characters of element names, attributes and text). A block is the decoded length as a
 * varint, then elements: a literal (tag bits 00: the bytes follow) or a copy of bytes already decoded (01: 4 to 11 bytes from up to
 * 2,047 back; 10 and 11: 1 to 64 bytes, the distance in the next two or four bytes). There is no signature and no checksum, so the
 * bytes count as a block only when they decode to their last byte, to exactly the length declared, every copy pointing inside what
 * was already decoded. Returns { out, copies } or null.
 */
function snappyBlock(buf) {
  if (!buf || buf.length < 8) return null; let p = 0; let len = 0; let shift = 0;
  for (;;) { if (p >= buf.length || shift > 28) return null; const b = buf[p++]; len += (b & 0x7f) * Math.pow(2, shift); if (!(b & 0x80)) break; shift += 7; }
  if (len < 64 || len > MAX_DECODED || len > (buf.length - p) * 64 + 64) return null; // a copy gives 64 bytes for 3 at most
  const out = Buffer.allocUnsafe(len); let o = 0; let copies = 0;
  while (p < buf.length) {
    const tag = buf[p++]; const kind = tag & 3;
    if (kind === 0) { let n = tag >>> 2; if (n >= 60) { const extra = n - 59; if (p + extra > buf.length) return null; n = 0; for (let i = 0; i < extra; i++) n += buf[p + i] * Math.pow(2, 8 * i); p += extra; } n += 1; if (p + n > buf.length || o + n > len) return null; buf.copy(out, o, p, p + n); p += n; o += n; continue; }
    let n; let off;
    if (kind === 1) { n = 4 + ((tag >>> 2) & 7); if (p >= buf.length) return null; off = ((tag >>> 5) << 8) | buf[p++]; }
    else if (kind === 2) { n = (tag >>> 2) + 1; if (p + 2 > buf.length) return null; off = buf.readUInt16LE(p); p += 2; }
    else { n = (tag >>> 2) + 1; if (p + 4 > buf.length) return null; off = buf.readUInt32LE(p); p += 4; }
    if (off === 0 || off > o || o + n > len) return null; for (let i = 0; i < n; i++) out[o + i] = out[o - off + i]; o += n; copies += 1;
  }
  return o === len ? { out, copies } : null;
}
const MAX_SNAPPY_LEAD = 256;   // bytes of text a body may start with before the block (a line of numbers, in Dynatrace's uploads)
const MIN_SNAPPY_COPIES = 4;
/** A Snappy block that is the whole of buf, or all of it after a short run of printable ASCII: { at, out, copies } or null. */
function snappyIn(buf) {
  if (!buf || buf.length < 32) return null; let at = 0; while (at < buf.length && at <= MAX_SNAPPY_LEAD && ((buf[at] >= 0x20 && buf[at] < 0x7f) || buf[at] === 0x0a || buf[at] === 0x0d || buf[at] === 0x09)) at += 1;
  if (at > MAX_SNAPPY_LEAD || buf.length - at < 24) return null; const r = snappyBlock(at ? buf.subarray(at) : buf); if (!r || r.copies < MIN_SNAPPY_COPIES) return null; return { at, out: r.out, copies: r.copies };
}

/** Where a decoded part was, in the words findings use. */
function decodedWhere(d, bodyWord) {
  const w = decodedPlace(d, bodyWord); return d.decoded_strings ? 'in readable strings of ' + w.slice(3) : w; // Binary data, read by its strings
}
function decodedPlace(d, bodyWord) {
  const ws = d.transport === 'websocket'; const fmt = d.format || 'compressed'; const body = d.part === 'address' ? 'the address' : 'the ' + (bodyWord || 'body');
  if (d.found_at === 'base64 text') return `in base64-encoded ${fmt}-compressed data in ${ws ? 'a socket frame' : body}`;
  if (d.found_at === 'after text') return `in a ${fmt}-compressed part of ${ws ? 'a socket frame' : body}, after ${d.compressed_offset} bytes of text`;
  if (d.found_at === 'utf-16 text') return `in ${fmt}-compressed text (its UTF-16 form) in ${d.in_json_string ? 'a JSON string in ' : ''}${ws ? 'a socket frame' : body}`;
  if (d.found_at === 'latin-1 text in JSON strings') return `in ${fmt}-compressed data written one byte per character in ${d.parts > 1 ? d.parts + ' JSON strings' : 'a JSON string'} in ${d.nested_in ? `the text of the ${d.nested_in}-compressed ` + (ws ? 'socket frame' : bodyWord || 'body') : ws ? 'a socket frame' : body}`;
  return ws ? `in a ${fmt}-compressed socket frame` : `in the ${fmt}-compressed ${bodyWord || 'body'}`;
}

// The journal keeps the first MAX_TEXT characters of a decoded text (decoded_text, marked decoded_text_truncated); the whole
// text, up to MAX_DECODED, is handed to the live matchers in memory only, so a typed value past that point (a session replay's full
// snapshot with a megabyte of style text first) is still found. Internally it travels as _full_text; what leaves this module has it as a
// property that is not enumerable (full_text), which JSON and object spreads leave out, so it is never journaled. withFullText puts it on
// a journal event built from a result, the same way (decoded_text_full).
function hideFull(r) { if (r && typeof r === 'object' && '_full_text' in r) { const t = r._full_text; delete r._full_text; if (typeof t === 'string') Object.defineProperty(r, 'full_text', { value: t, enumerable: false }); } return r; }
function withFullText(event, dec) { if (dec && typeof dec.full_text === 'string') Object.defineProperty(event, 'decoded_text_full', { value: dec.full_text, enumerable: false }); return event; }
function decodeBodiesExported(args) { return decodeBodies(args).map(hideFull); }
function decodeBodyExported(args) { return hideFull(decodeBody(args)); }
module.exports = { decodeBodies: decodeBodiesExported, decodedWhere, decodeBody: decodeBodyExported, withFullText, bodyBytes, formatOf, lzUtf8, snappyBlock, snappyIn, BODY_DECODER_VERSION, MAX_DECODED, MAX_TEXT };
