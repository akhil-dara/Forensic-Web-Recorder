'use strict';
// LZ-string (the compressToBase64 / compressToEncodedURIComponent format some page scripts use to shrink what they send) written
// out here so outgoing payloads can be read. The format has no checksum, so app/body-decoder.js counts a decode only when
// compressing the decoded text again gives back exactly the characters that were sent. Pure logic, no Electron.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
const URI = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
const MAX_OUT = 8 * 1024 * 1024; // characters; decoding stops beyond this
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function compress(input, bitsPerChar, charOf) {
  if (typeof input !== 'string') return '';
  const dict = Object.create(null); const toCreate = Object.create(null); const out = [];
  let w = '', enlargeIn = 2, dictSize = 3, numBits = 2, val = 0, pos = 0;
  const bit = (b) => { val = (val << 1) | b; if (pos === bitsPerChar - 1) { pos = 0; out.push(charOf(val)); val = 0; } else pos += 1; };
  const bits = (value, n) => { for (let i = 0; i < n; i++) { bit(value & 1); value >>= 1; } };
  const grow = () => { enlargeIn -= 1; if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits += 1; } };
  const emit = (s) => {
    if (has(toCreate, s)) {
      const code = s.charCodeAt(0);
      if (code < 256) { bits(0, numBits); bits(code, 8); } else { bits(1, numBits); bits(code, 16); }
      grow(); delete toCreate[s];
    } else bits(dict[s], numBits);
    grow();
  };
  for (let k = 0; k < input.length; k++) {
    const c = input.charAt(k);
    if (!has(dict, c)) { dict[c] = dictSize++; toCreate[c] = true; }
    const wc = w + c;
    if (has(dict, wc)) w = wc;
    else { emit(w); dict[wc] = dictSize++; w = c; }
  }
  if (w !== '') emit(w);
  bits(2, numBits);
  for (;;) { val <<= 1; if (pos === bitsPerChar - 1) { out.push(charOf(val)); break; } pos += 1; }
  return out.join('');
}

function decompress(length, resetValue, valueAt) {
  const dict = [0, 1, 2]; const result = []; let enlargeIn = 4, dictSize = 4, numBits = 3, w, c, outLen = 0;
  const data = { val: valueAt(0), position: resetValue, index: 1 };
  const read = (n) => { let r = 0, power = 1; const max = Math.pow(2, n); while (power !== max) { const b = data.val & data.position; data.position >>= 1; if (data.position === 0) { data.position = resetValue; data.val = valueAt(data.index++); } r |= (b > 0 ? 1 : 0) * power; power <<= 1; } return r; };
  switch (read(2)) { case 0: c = String.fromCharCode(read(8)); break; case 1: c = String.fromCharCode(read(16)); break; case 2: return ''; default: return null; }
  dict[3] = c; w = c; result.push(c); outLen = 1;
  for (;;) {
    if (data.index > length) return null;
    let code = read(numBits);
    if (code === 0) { dict[dictSize++] = String.fromCharCode(read(8)); code = dictSize - 1; enlargeIn -= 1; }
    else if (code === 1) { dict[dictSize++] = String.fromCharCode(read(16)); code = dictSize - 1; enlargeIn -= 1; }
    else if (code === 2) return result.join('');
    if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits += 1; }
    let entry;
    if (dict[code]) entry = dict[code]; else if (code === dictSize) entry = w + w.charAt(0); else return null;
    result.push(entry); outLen += entry.length; if (outLen > MAX_OUT) return null;
    dict[dictSize++] = w + entry.charAt(0); enlargeIn -= 1; w = entry;
    if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits += 1; }
  }
}

function indexer(alphabet) { const m = new Map(); for (let i = 0; i < alphabet.length; i++) m.set(alphabet.charAt(i), i); return (ch) => (m.has(ch) ? m.get(ch) : 0); }
const B64_AT = indexer(B64); const URI_AT = indexer(URI);

function compressToBase64(input) { const r = compress(input, 6, (a) => B64.charAt(a)); return r + ['', '===', '==', '='][r.length % 4]; }
function decompressFromBase64(input) { if (typeof input !== 'string' || !input) return null; return decompress(input.length, 32, (i) => B64_AT(input.charAt(i))); }
function compressToEncodedURIComponent(input) { return compress(input, 6, (a) => URI.charAt(a)); }
function decompressFromEncodedURIComponent(input) { if (typeof input !== 'string' || !input) return null; const s = input.replace(/ /g, '+'); return decompress(s.length, 32, (i) => URI_AT(s.charAt(i))); }

/** The text an LZ-string run holds, only when compressing that text again gives back exactly the run; else null. */
// The UTF-16 forms: compressToUTF16 (15 bits per character, each plus 32, then a space) and compress (16 bits per character, any
// code unit). Both are text with mostly non-Latin characters, sent inside a JSON string or as a text body or frame.
function compressToUTF16(input) { return compress(input, 15, (a) => String.fromCharCode(a + 32)) + ' '; }
function decompressFromUTF16(input) { if (typeof input !== 'string' || !input) return null; return decompress(input.length, 16384, (i) => input.charCodeAt(i) - 32); }
function compressRaw(input) { return compress(input, 16, (a) => String.fromCharCode(a)); }
function decompressRaw(input) { if (typeof input !== 'string' || !input) return null; return decompress(input.length, 32768, (i) => input.charCodeAt(i)); }
/** A UTF-16 LZ-string text, counted only when compressing its decoded text again gives back exactly the same characters. */
function verifiedLz16(s) {
  if (typeof s !== 'string' || s.length < 8) return null;
  for (const [alphabet, dec, enc] of [['utf-16', decompressFromUTF16, compressToUTF16], ['raw utf-16', decompressRaw, compressRaw]]) {
    let text = null; try { text = dec(s); } catch (_) { text = null; }
    if (typeof text === 'string' && text.length && enc(text) === s) return { alphabet, text };
  }
  return null;
}

function verifiedLz(run) {
  const tries = [];
  if (/^[A-Za-z0-9+/]+={0,3}$/.test(run)) tries.push(['base64', decompressFromBase64, compressToBase64]);
  if (/^[A-Za-z0-9+$-]+$/.test(run)) tries.push(['uri-safe', decompressFromEncodedURIComponent, compressToEncodedURIComponent]);
  for (const [alphabet, dec, enc] of tries) {
    let text = null; try { text = dec(run); } catch (_) { text = null; }
    if (typeof text === 'string' && text.length && enc(text) === run) return { alphabet, text };
  }
  return null;
}

module.exports = { compressToBase64, decompressFromBase64, compressToEncodedURIComponent, decompressFromEncodedURIComponent, verifiedLz, compressToUTF16, decompressFromUTF16, compressRaw, decompressRaw, verifiedLz16 };
