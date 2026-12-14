/*
 * DNS over HTTPS decoder.
 *
 * A page can resolve names by asking a resolver over ordinary HTTPS instead of using the machine's DNS.
 * Those lookups never reach the machine's DNS logs, so the recorder decodes them from the traffic it holds:
 * the question (which name, which record type) and the answer (addresses, aliases, text records).
 *
 * Two forms are in use and both are decoded:
 *   JSON  (application/dns-json, or /resolve?name=…)          Google and Cloudflare style
 *   wire  (application/dns-message, POST body or GET ?dns=…)   RFC 8484, the DNS message itself
 *
 * The decoded result is a derived view. The request and the response body stay the evidence.
 * Runs in Node (recorder, report) and in the browser (case viewer); no dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FWRDoh = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DOH_DECODER_VERSION = '1.0.0';
  var TYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS', 255: 'ANY', 257: 'CAA' };
  var RCODES = { 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' };
  function typeName(t) { var n = Number(t); return isFinite(n) && String(t).trim() !== '' && /^\d+$/.test(String(t).trim()) ? (TYPES[n] || 'TYPE' + n) : String(t || '').toUpperCase() || 'A'; }
  function trimDot(name) { var s = String(name || ''); return s.length > 1 && s.charAt(s.length - 1) === '.' ? s.slice(0, -1) : s; }

  /** True when a request or response is a DNS-over-HTTPS exchange. headers may be request or response headers. */
  function isDoh(url, mime, headers) {
    var ct = ''; var accept = ''; var h = headers || {};
    Object.keys(h).forEach(function (k) { var lk = k.toLowerCase(); if (lk === 'content-type') ct = String(h[k]); if (lk === 'accept') accept = String(h[k]); });
    if (/application\/dns-(message|json)/i.test(ct + ' ' + accept + ' ' + String(mime || ''))) return true;
    var u = String(url || '').slice(0, 4096); var q = u.indexOf('?'); var pathPart = (q < 0 ? u : u.slice(0, q)).toLowerCase(); if (pathPart.slice(-10) === '/dns-query') return true;
    if (q >= 0 && pathPart.slice(-8) === '/resolve') { var query = u.slice(q + 1).toLowerCase(); return query.indexOf('name=') === 0 || query.indexOf('&name=') >= 0; }
    return false;
  }

  function bytesFromBase64Url(text) {
    var s = String(text || '').replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    try {
      if (typeof Buffer !== 'undefined' && Buffer.from) { var b = Buffer.from(s, 'base64'); var out = []; for (var i = 0; i < b.length; i++) out.push(b[i]); return out; }
      var bin = atob(s); var arr = []; for (var j = 0; j < bin.length; j++) arr.push(bin.charCodeAt(j) & 255); return arr;
    } catch (_) { return null; }
  }

  /** Reads a DNS name at offset, following compression pointers. Returns { name, next }. */
  function readName(b, off) {
    var labels = []; var pos = off; var next = -1; var jumps = 0;
    while (pos < b.length) {
      var len = b[pos];
      if (len === 0) { pos += 1; break; }
      if ((len & 0xc0) === 0xc0) { if (pos + 1 >= b.length || jumps > 20) throw new Error('bad name pointer'); if (next < 0) next = pos + 2; pos = ((len & 0x3f) << 8) | b[pos + 1]; jumps += 1; continue; }
      if (pos + 1 + len > b.length) throw new Error('name runs past the message');
      var label = ''; for (var i = 0; i < len; i++) label += String.fromCharCode(b[pos + 1 + i]);
      labels.push(label); pos += 1 + len;
    }
    return { name: labels.join('.') || '.', next: next < 0 ? pos : next };
  }
  function hex(b, from, to) { var s = ''; for (var i = from; i < to; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; }
  function rdata(b, type, off, len) {
    var end = off + len;
    if (type === 1 && len === 4) return b[off] + '.' + b[off + 1] + '.' + b[off + 2] + '.' + b[off + 3];
    if (type === 28 && len === 16) { var parts = []; for (var i = 0; i < 16; i += 2) parts.push(((b[off + i] << 8) | b[off + i + 1]).toString(16)); return parts.join(':').replace(/(^|:)0(:0)+(:|$)/, '::'); }
    if (type === 5 || type === 2 || type === 12) return readName(b, off).name;
    if (type === 15) return ((b[off] << 8) | b[off + 1]) + ' ' + readName(b, off + 2).name;
    if (type === 16) { var out = []; var p = off; while (p < end) { var l = b[p]; var s = ''; for (var k = 0; k < l && p + 1 + k < end; k++) s += String.fromCharCode(b[p + 1 + k]); out.push(s); p += 1 + l; } return out.join(''); }
    return 'hex ' + hex(b, off, end);
  }

  /** Decodes a DNS message (array of byte values, Uint8Array or Buffer). Returns null when it is not one. */
  function decodeWire(bytes) {
    try {
      var b = bytes; if (!b || b.length < 12) return null;
      var flags = (b[2] << 8) | b[3]; var qd = (b[4] << 8) | b[5]; var an = (b[6] << 8) | b[7];
      if (qd > 8 || an > 200) return null;
      var off = 12; var questions = []; var answers = [];
      for (var q = 0; q < qd; q++) { var n = readName(b, off); off = n.next; var qt = (b[off] << 8) | b[off + 1]; off += 4; questions.push({ name: trimDot(n.name), type: typeName(qt) }); }
      for (var a = 0; a < an && off < b.length; a++) {
        var rn = readName(b, off); off = rn.next; if (off + 10 > b.length) break;
        var t = (b[off] << 8) | b[off + 1]; var ttl = ((b[off + 4] << 24) | (b[off + 5] << 16) | (b[off + 6] << 8) | b[off + 7]) >>> 0; var len = (b[off + 8] << 8) | b[off + 9]; off += 10;
        if (off + len > b.length) break;
        answers.push({ name: trimDot(rn.name), type: typeName(t), ttl: ttl, data: trimDot(rdata(b, t, off, len)) }); off += len;
      }
      return { form: 'wire', is_response: Boolean(flags & 0x8000), rcode: RCODES[flags & 15] || 'RCODE' + (flags & 15), questions: questions, answers: answers };
    } catch (_) { return null; }
  }

  /** Decodes the JSON form. Returns null when the text is not a DNS JSON answer. */
  function decodeJson(text) {
    var j; try { j = JSON.parse(String(text || '')); } catch (_) { return null; }
    if (!j || typeof j !== 'object' || (j.Status === undefined && !j.Question && !j.Answer)) return null;
    var list = function (v) { return Array.isArray(v) ? v : v ? [v] : []; };
    return {
      form: 'json', is_response: true, rcode: RCODES[Number(j.Status)] || (j.Status === undefined ? 'not stated' : 'RCODE' + j.Status),
      questions: list(j.Question).map(function (q) { return { name: trimDot(q.name), type: typeName(q.type) }; }),
      answers: list(j.Answer).map(function (a) { return { name: trimDot(a.name), type: typeName(a.type), ttl: Number(a.TTL) || 0, data: trimDot(String(a.data === undefined ? '' : a.data).replace(/^"([\s\S]*)"$/, '$1')) }; })
    };
  }

  /** The question as far as the address alone tells it: ?name=&type= (JSON form) or ?dns= (wire form in the address). */
  function questionFromUrl(url) {
    var s = String(url || ''); var qi = s.indexOf('?'); if (qi < 0) return null;
    var params = {}; s.slice(qi + 1).split('#')[0].split('&').forEach(function (kv) { var i = kv.indexOf('='); var k = i < 0 ? kv : kv.slice(0, i); var v = i < 0 ? '' : kv.slice(i + 1); try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (_) { /* keep as written */ } params[k.toLowerCase()] = v; });
    if (params.dns) { var bytes = bytesFromBase64Url(params.dns); var m = bytes ? decodeWire(bytes) : null; return m && m.questions.length ? { form: 'wire', questions: m.questions } : null; }
    if (params.name) return { form: 'json', questions: [{ name: trimDot(params.name), type: typeName(params.type || params.rr_type || 'A') }] };
    return null;
  }

  /** Decodes a response body. body is a Buffer/Uint8Array/array of bytes; mime is the response type. */
  function decodeAnswer(body, mime) {
    if (!body || !body.length) return null;
    var looksJson = /json/i.test(String(mime || '')) || body[0] === 0x7b;
    if (looksJson) { var text = ''; for (var i = 0; i < body.length && i < 262144; i++) text += String.fromCharCode(body[i]); try { text = decodeURIComponent(escape(text)); } catch (_) { /* not UTF-8: keep bytes as text */ } var j = decodeJson(text); if (j) return j; }
    return decodeWire(body);
  }

  return { DOH_DECODER_VERSION: DOH_DECODER_VERSION, isDoh: isDoh, decodeWire: decodeWire, decodeJson: decodeJson, decodeAnswer: decodeAnswer, questionFromUrl: questionFromUrl, bytesFromBase64Url: bytesFromBase64Url, typeName: typeName };
});
