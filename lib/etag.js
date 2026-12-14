/*
 * ETag decoder and case-level ETag analysis.
 *
 * Many origin servers build their ETag from file-system metadata, so the validator often encodes the
 * file's modification time, its size and sometimes its inode. Decoding it recovers when the served file
 * was last changed on the server even when Last-Modified is absent or rewritten by a proxy, and the
 * request side (If-None-Match) shows which validators the browser replayed.
 *
 * The approach follows Hindsight's ETag analysis (pyhindsight/lib/etag.py, RyanDFIR/hindsight): every
 * server format whose shape matches is tried, and a reading is only kept when the other evidence in the
 * exchange (Last-Modified, Content-Length, the bytes on the wire) does not contradict it. Formats whose
 * shape is generic (a bare number, sixteen hex digits) need Last-Modified to confirm them. This is an
 * independent JavaScript implementation; no code is copied.
 *
 * Pure functions only: no Node APIs, no DOM. Shared by Node, the recorder UI and the offline viewer.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FWREtag = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ETAG_DECODER_VERSION = '1.0.0';
  var UNIX_FILETIME_OFFSET_MS = 11644473600000; // 1601-01-01 → 1970-01-01
  var DOTNET_TICKS_OFFSET_MS = 62135596800000; // 0001-01-01 → 1970-01-01
  var MIN_PLAUSIBLE_MS = Date.UTC(1990, 0, 1);
  var MAX_PLAUSIBLE_MS = Date.UTC(2100, 0, 1);
  var hasBigInt = typeof BigInt === 'function';

  function iso(ms) { return isFinite(ms) ? new Date(ms).toISOString() : null; }
  function plausible(ms, ceilingMs) { return isFinite(ms) && ms >= MIN_PLAUSIBLE_MS && ms <= Math.min(MAX_PLAUSIBLE_MS, ceilingMs || MAX_PLAUSIBLE_MS); }
  function hexToNumber(hex) { return parseInt(hex, 16); }
  /** Exact for 64-bit hex when BigInt exists; the result is milliseconds, so the precision loss of Number is below 1 ms. */
  function hexDiv(hex, divisor) { if (hasBigInt) { var b = BigInt('0x' + hex); return Number(b / BigInt(divisor)) + Number(b % BigInt(divisor)) / divisor; } return parseInt(hex, 16) / divisor; }
  function filetimeHexToMs(hex) { return hexDiv(hex, 10000) - UNIX_FILETIME_OFFSET_MS; }
  function parseHttpDate(value) { if (!value) return NaN; var ms = Date.parse(String(value)); return isFinite(ms) ? ms : NaN; }
  function bytesLabel(n) { if (!isFinite(n)) return ''; return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'; }

  /** Split an ETag header value into its opaque tag and weakness flag (RFC 9110 §8.8.3). */
  function parseEtag(raw) {
    var text = String(raw == null ? '' : raw).trim();
    var weak = /^W\//i.test(text); if (weak) text = text.slice(2).trim();
    var quoted = text.length >= 2 && text[0] === '"' && text[text.length - 1] === '"';
    var value = quoted ? text.slice(1, -1) : text;
    return { raw: String(raw == null ? '' : raw), value: value, weak: weak, quoted: quoted, wellformed: quoted && !/["\s]/.test(value) };
  }

  /** IIS writes the eight FILETIME bytes least-significant first with %x, so bytes below 0x10 lose their leading zero. Enumerate every split. */
  function iisFiletimes(digits) {
    var out = []; var n = digits.length;
    (function walk(pos, bytes) {
      if (bytes.length === 8) { if (pos === n) out.push(bytes.slice()); return; }
      var remainingBytes = 8 - bytes.length; var remainingDigits = n - pos;
      if (remainingDigits < remainingBytes || remainingDigits > remainingBytes * 2) return;
      bytes.push(digits.substr(pos, 1)); walk(pos + 1, bytes); bytes.pop();
      if (pos + 2 <= n && digits[pos] !== '0') { bytes.push(digits.substr(pos, 2)); walk(pos + 2, bytes); bytes.pop(); }
    })(0, []);
    return out.map(function (bytes) {
      var be = bytes.map(function (b) { return b.length === 1 ? '0' + b : b; }).reverse().join('');
      return filetimeHexToMs(be);
    });
  }

  /**
   * Every decoder returns zero or more candidate readings:
   * { format, modified_ms?, size?, notes[], generic?, kind: 'timestamp'|'content-hash'|'opaque' }
   */
  var DECODERS = [
    function apacheThreeField(v) {
      var m = /^([0-9a-f]{1,16})-([0-9a-f]{1,16})-([0-9a-f]{1,16})(?:-(gzip|br|zstd|deflate))?$/.exec(v); if (!m) return [];
      return [{ format: 'Apache httpd (inode-size-mtime)', kind: 'timestamp', modified_ms: hexDiv(m[3], 1000), size: hexToNumber(m[2]), size_is_identity: Boolean(m[4]), notes: ['inode ' + hexToNumber(m[1])].concat(m[4] ? ['suffix -' + m[4] + ': mod_deflate/brotli appended it; size is the uncompressed file'] : []) }];
    },
    function hyphenatedHexPair(v) {
      var m = /^([0-9a-f]{1,16})-([0-9a-f]{1,16})(?:-(gzip|br|zstd|deflate))?$/.exec(v); if (!m) return [];
      var a = m[1]; var b = m[2]; var suffix = m[3];
      var readings = [{ format: 'Apache httpd (size-mtime)', kind: 'timestamp', size: hexToNumber(a), modified_ms: hexDiv(b, 1000), size_is_identity: Boolean(suffix), notes: suffix ? ['suffix -' + suffix + ': size is the uncompressed file'] : ['FileETag MTime Size (no inode)'] }];
      if (!suffix) {
        readings.unshift({ format: 'nginx (mtime-size)', kind: 'timestamp', modified_ms: hexToNumber(a) * 1000, size: hexToNumber(b), notes: [] });
        readings.push({ format: 'Express / send (size-mtime)', kind: 'timestamp', size: hexToNumber(a), modified_ms: hexToNumber(b), notes: ['Node.js static file middleware'] });
      }
      return readings;
    },
    function iis(v) {
      var m = /^([0-9a-f]{8,16}):([0-9a-f]{1,8})$/.exec(v); if (!m) return [];
      var change = hexToNumber(m[2]);
      return iisFiletimes(m[1]).map(function (ms) { return { format: 'Microsoft IIS (FILETIME:change number)', kind: 'timestamp', modified_ms: ms, notes: ['metabase/configuration change number ' + change] }; });
    },
    function tomcat(v) {
      var m = /^(\d{1,13})-(\d{12,13})$/.exec(v); if (!m) return [];
      return [{ format: 'Apache Tomcat (size-mtime ms)', kind: 'timestamp', size: Number(m[1]), modified_ms: Number(m[2]), notes: [] }];
    },
    function werkzeug(v) {
      var m = /^(\d{9,10}\.\d{1,9})-(\d{1,13})(?:-(\d{1,10}))?$/.exec(v); if (!m) return [];
      return [{ format: 'Werkzeug / Flask (mtime-size-adler32)', kind: 'timestamp', modified_ms: Math.round(Number(m[1]) * 1000), size: Number(m[2]), notes: m[3] ? ['adler32 of path ' + m[3]] : [] }];
    },
    function althttpd(v) {
      var m = /^m([0-9a-f]{1,8})s([0-9a-f]{1,8})$/.exec(v); if (!m) return [];
      return [{ format: 'althttpd (m<mtime>s<size>)', kind: 'timestamp', modified_ms: hexToNumber(m[1]) * 1000, size: hexToNumber(m[2]), notes: [] }];
    },
    function azure(v) {
      var m = /^0x([0-9A-Fa-f]{15,16})$/.exec(v); if (!m) return [];
      return [{ format: 'Azure Storage (.NET ticks)', kind: 'timestamp', modified_ms: hexDiv(m[1], 10000) - DOTNET_TICKS_OFFSET_MS, notes: ['last write of the blob/entity'] }];
    },
    function microsoftHash(v) {
      if (!/^0x[0-9A-Fa-f]{64}$/.test(v)) return [];
      return [{ format: 'Microsoft 256-bit validator', kind: 'content-hash', notes: ['hash-like; carries no timestamp'] }];
    },
    function aspNetCore(v, ctx) {
      if (!/^[0-9a-fA-F]{15,16}$/.test(v)) return [];
      var out = [];
      if (/^[0-9a-f]+$/.test(v) && hasBigInt && isFinite(ctx.size)) { var ft = BigInt('0x' + v) ^ BigInt(ctx.size); out.push({ format: 'ASP.NET Core static files (FILETIME xor size)', kind: 'timestamp', generic: true, modified_ms: Number(ft / BigInt(10000)) - UNIX_FILETIME_OFFSET_MS, size: ctx.size, size_is_identity: true, notes: ['size taken from the response; decoded = value xor size'] }); }
      if (/^[0-9A-F]+$/.test(v) || /^[0-9a-f]+$/.test(v)) out.push({ format: '.NET FILETIME', kind: 'timestamp', generic: true, modified_ms: filetimeHexToMs(v), notes: [] });
      return out;
    },
    function expressBody(v) {
      var m = /^([0-9a-f]{1,10})-([A-Za-z0-9+/]{27})$/.exec(v); if (!m) return [];
      return [{ format: 'Express / etag (size-SHA1 of body)', kind: 'content-hash', size: hexToNumber(m[1]), notes: ['first 27 base64 chars of SHA-1 over the body'] }];
    },
    function akamai(v) {
      var m = /^([0-9a-fA-F]{32}):(\d{9,10})$/.exec(v); if (!m) return [];
      return [{ format: 'Akamai NetStorage (MD5:mtime)', kind: 'timestamp', modified_ms: Number(m[2]) * 1000, notes: ['MD5 ' + m[1].toLowerCase()] }];
    },
    function md5(v) {
      var m = /^([0-9a-fA-F]{32})(?:-(\d{1,5}))?$/.exec(v); if (!m) return [];
      return [{ format: m[2] ? 'Amazon S3 multipart (MD5 of part MD5s-parts)' : 'MD5 content hash (S3, CloudFront, GCS and many CDNs)', kind: 'content-hash', notes: m[2] ? [m[2] + ' upload part(s); not the MD5 of the whole file'] : ['MD5 of the stored object bytes'] }];
    },
    function shaHex(v) {
      if (/^[0-9a-f]{40}$/i.test(v)) return [{ format: 'SHA-1 hex (content or git object hash)', kind: 'content-hash', notes: [] }];
      if (/^[0-9a-f]{64}$/i.test(v)) return [{ format: 'SHA-256 hex content hash', kind: 'content-hash', notes: [] }];
      return [];
    },
    function qiniu(v) {
      if (!/^[Fl][A-Za-z0-9_-]{27}$/.test(v)) return [];
      return [{ format: 'Qiniu Kodo (urlsafe-base64 SHA-1)', kind: 'content-hash', notes: [] }];
    },
    function unixSeconds(v) {
      if (!/^\d{9,10}$/.test(v)) return [];
      return [{ format: 'Unix seconds', kind: 'timestamp', generic: true, modified_ms: Number(v) * 1000, notes: [] }];
    }
  ];

  /**
   * Decode one ETag. ctx: { lastModified, serverDate, size (Content-Length), sizes[] (other byte counts seen) }.
   * Returns { raw, value, weak, wellformed, kind, best, candidates[], rejected[] }.
   */
  function analyze(raw, ctx) {
    ctx = ctx || {};
    var parsed = parseEtag(raw);
    var lmMs = parseHttpDate(ctx.lastModified);
    var dateMs = parseHttpDate(ctx.serverDate);
    var ceiling = isFinite(dateMs) ? dateMs + 86400000 : MAX_PLAUSIBLE_MS;
    var sizes = [ctx.size].concat(ctx.sizes || []).map(Number).filter(function (n) { return isFinite(n) && n >= 0; });
    var size = sizes.length ? sizes[0] : NaN;
    var candidates = []; var rejected = [];
    var value = parsed.value;
    if (value) DECODERS.forEach(function (decode) {
      (decode(value, { size: size }) || []).forEach(function (c) {
        c.checks = {};
        if (c.kind === 'timestamp') {
          if (!plausible(c.modified_ms, ceiling)) return; // impossible reading for this shape
          c.modified_utc = iso(c.modified_ms);
          if (isFinite(lmMs)) c.checks.last_modified = Math.abs(Math.floor(c.modified_ms / 1000) * 1000 - lmMs) <= 1000;
        }
        if (isFinite(c.size) && sizes.length && !c.size_is_identity) c.checks.size = sizes.indexOf(c.size) >= 0;
        var keys = Object.keys(c.checks); var passed = keys.filter(function (k) { return c.checks[k]; });
        c.confirmed = passed.length > 0;
        c.contradicted = keys.length > 0 && passed.length === 0;
        if (c.generic && !c.checks.last_modified) { if (isFinite(lmMs)) c.contradicted = true; else c.notes = c.notes.concat(['unconfirmed: shape is generic and no Last-Modified was sent']); }
        (c.contradicted ? rejected : candidates).push(c);
      });
    });
    var rank = function (c) { return (c.confirmed ? 0 : 2) + (c.generic ? 1 : 0) + (c.kind === 'timestamp' ? 0 : 0.5); };
    candidates.sort(function (a, b) { return rank(a) - rank(b); });
    var best = candidates[0] || null;
    var kind = !value ? 'empty' : best ? best.kind : 'opaque';
    return { decoder_version: ETAG_DECODER_VERSION, raw: parsed.raw, value: value, weak: parsed.weak, wellformed: parsed.wellformed, kind: kind, best: best, candidates: candidates, rejected: rejected, last_modified_ms: isFinite(lmMs) ? lmMs : null, server_date_ms: isFinite(dateMs) ? dateMs : null };
  }

  /** One line for the header inspector. */
  function describe(result) {
    if (!result || !result.value) return '';
    var b = result.best; var parts = [];
    if (result.weak) parts.push('weak validator');
    if (!b) { parts.push(result.wellformed ? 'opaque: no known server format' : 'malformed (not a quoted entity-tag)'); return parts.join(' · '); }
    parts.push(b.format);
    if (b.modified_utc) parts.push('file modified ' + b.modified_utc.replace('T', ' ').replace(/\.\d+Z$/, ' UTC'));
    if (isFinite(b.size)) parts.push(bytesLabel(b.size));
    var ok = Object.keys(b.checks || {}).filter(function (k) { return b.checks[k]; }).map(function (k) { return k === 'last_modified' ? 'matches Last-Modified' : 'matches size'; });
    if (ok.length) parts.push(ok.join(', '));
    if (b.notes && b.notes.length) parts.push(b.notes.join('; '));
    if (result.candidates.length > 1) parts.push((result.candidates.length - 1) + ' other reading(s)');
    return parts.join(' · ');
  }

  function lowerHeaders(h) { var o = {}; Object.keys(h || {}).forEach(function (k) { o[k.toLowerCase()] = Array.isArray(h[k]) ? h[k].join(', ') : String(h[k]); }); return o; }
  function hostOf(url) { var m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(String(url || '')); return m ? m[1].toLowerCase() : ''; }
  function siteOf(host) { var parts = String(host || '').split('.'); return parts.length <= 2 ? host : parts.slice(-2).join('.'); }
  function entropyBits(s) { var f = {}; for (var i = 0; i < s.length; i++) f[s[i]] = (f[s[i]] || 0) + 1; var h = 0; Object.keys(f).forEach(function (c) { var p = f[c] / s.length; h -= p * Math.log2(p); }); return h * s.length; }
  /** Split an If-None-Match list into its entity-tags (comma-separated, quoted; "*" allowed). */
  function splitValidators(header) { var out = []; String(header || '').replace(/(W\/)?"[^"]*"|\*/gi, function (m) { out.push(m); return m; }); return out; }

  /**
   * Walk a case's events in order and build ETag evidence:
   * rows (one per response carrying an ETag), revalidations (requests with If-None-Match), and findings.
   * Events are expected to carry _ms (case-model adds it); event indices refer to the given array.
   */
  function analyzeCase(events) {
    var rows = []; var revalidations = []; var findings = [];
    var issued = {}; // normalised validator → first row index
    var pageSiteByTab = {};
    var norm = function (v) { var p = parseEtag(v); return p.value; };
    (events || []).forEach(function (e, i) {
      if (e.type === 'did-navigate' || e.type === 'analyst-navigation' || e.type === 'analyst-address-navigation') { var hs = hostOf(e.url); if (hs) pageSiteByTab[e.tab_id] = siteOf(hs); }
      if (e.type === 'network-request') {
        var rq = lowerHeaders(e.request_headers);
        if (rq['if-none-match']) {
          var validators = splitValidators(rq['if-none-match']); if (!validators.length) validators = [rq['if-none-match']];
          var unknown = validators.filter(function (v) { return v !== '*' && !Object.prototype.hasOwnProperty.call(issued, norm(v)); });
          var rv = { event_index: i, url: e.url, host: hostOf(e.url), validators: validators, if_modified_since: rq['if-modified-since'] || '', unknown: unknown, ms: e._ms };
          revalidations.push(rv);
          if (unknown.length) findings.push({ id: 'etag-unissued-validator', weight: 'notable', host: rv.host, title: 'If-None-Match replayed a validator this case never received (' + rv.host + ')', detail: 'The request to ' + e.url + ' carried ' + unknown.join(', ') + '. Each case starts with an empty browser cache, so this value was not cached during the recording: it was set by page script or a service worker (a classic ETag-tracking or cache-sync pattern), or it came from storage that existed before the case.', event_index: i });
        }
        return;
      }
      if (e.type !== 'network-response' || !e.response_headers) return;
      var res = lowerHeaders(e.response_headers); if (!res.etag) return;
      var contentLength = Number(res['content-length']);
      var result = analyze(res.etag, { lastModified: res['last-modified'], serverDate: res.date, size: isFinite(contentLength) ? contentLength : undefined, sizes: [e.decoded_body_length, e.body_size].filter(function (n) { return isFinite(Number(n)); }) });
      var key = norm(res.etag); if (key && !Object.prototype.hasOwnProperty.call(issued, key)) issued[key] = rows.length;
      var host = hostOf(e.url); var best = result.best;
      var row = { event_index: i, ms: e._ms, url: e.url, host: host, status: e.status, mime_type: e.mime_type || (res['content-type'] || '').split(';')[0], etag: res.etag, weak: result.weak, kind: result.kind, format: best ? best.format : (result.wellformed ? 'opaque' : 'malformed'), modified_utc: best && best.modified_utc || null, size: best && isFinite(best.size) ? best.size : null, confirmed: Boolean(best && best.confirmed), generic: Boolean(best && best.generic), notes: best ? best.notes : [], last_modified: res['last-modified'] || '', server: res.server || '', server_date: res.date || '', other_readings: result.candidates.slice(1).map(function (c) { return c.format + (c.modified_utc ? ' ' + c.modified_utc : ''); }), rejected: result.rejected.map(function (c) { return c.format + (c.modified_utc ? ' ' + c.modified_utc : ''); }), description: describe(result) };
      if (best && best.modified_utc && result.server_date_ms) row.age_hours = Math.round((result.server_date_ms - best.modified_ms) / 36e5 * 10) / 10;
      rows.push(row);
      // Fresh deployment: a document or script whose file changed shortly before it was served.
      if (best && best.kind === 'timestamp' && !best.generic && row.age_hours !== undefined && row.age_hours >= 0 && row.age_hours < 48 && /html|javascript/i.test(row.mime_type || '')) findings.push({ id: 'etag-fresh-file', weight: 'info', host: host, title: 'Served file changed ' + (row.age_hours < 1 ? 'under an hour' : Math.round(row.age_hours) + ' h') + ' before it was served (' + host + ')', detail: best.format + ' ETag ' + res.etag + ' decodes to ' + best.modified_utc + ' against server Date ' + res.date + '.', event_index: i });
      // Header inconsistency: an unambiguous file-system ETag that disagrees with Last-Modified.
      var strict = result.rejected.filter(function (c) { return c.kind === 'timestamp' && !c.generic && c.checks.last_modified === false && /inode-size-mtime|IIS/.test(c.format); });
      if (!best && strict.length) findings.push({ id: 'etag-lastmodified-mismatch', weight: 'info', host: host, title: 'ETag time disagrees with Last-Modified on ' + host, detail: strict[0].format + ' ETag ' + res.etag + ' decodes to ' + strict[0].modified_utc + ' but Last-Modified says ' + res['last-modified'] + '. A proxy or the application rewrote one of the two headers.', event_index: i });
      // Tracking: a small cross-site response whose ETag is a long, high-entropy opaque token.
      var pageSite = pageSiteByTab[e.tab_id]; var small = isFinite(contentLength) ? contentLength <= 2048 : /image\/(gif|png)|text\/plain/i.test(row.mime_type || '');
      if (!best && result.wellformed && result.value.length >= 16 && entropyBits(result.value) >= 64 && small && pageSite && siteOf(host) !== pageSite) findings.push({ id: 'etag-tracking-candidate', weight: 'info', host: host, title: 'Possible ETag tracking identifier from ' + host, detail: 'A small cross-site response (' + (isFinite(contentLength) ? contentLength + ' bytes' : row.mime_type) + ') carried a high-entropy opaque ETag ' + res.etag + '. A browser replays it as If-None-Match on the next visit, which can re-identify the user without cookies.', event_index: i });
    });
    return { decoder_version: ETAG_DECODER_VERSION, rows: rows, revalidations: revalidations, findings: findings, decoded: rows.filter(function (r) { return r.modified_utc || r.size !== null; }).length };
  }

  return { ETAG_DECODER_VERSION: ETAG_DECODER_VERSION, parseEtag: parseEtag, analyze: analyze, describe: describe, analyzeCase: analyzeCase, splitValidators: splitValidators };
});
