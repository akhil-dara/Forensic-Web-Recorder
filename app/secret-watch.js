'use strict';
// Text typed into sensitive fields (passwords, one-time codes, card numbers…) is never written to the journal: the page preload
// keeps only its length and hash. To still notice when a page sends that text somewhere, the preload hands the current value of
// such a field to the main process, which keeps it in memory for the life of the case only, and checks outgoing request addresses,
// request bodies, beacons and socket frames for it. What is journaled is the fact: the field label, the value's length and hash,
// how many characters matched, the encoding, where the text appeared and where it went. Never the value.
//
// These ways of sending are matched:
//   - the value (or its first characters) written plainly, URL- or form-encoded, or base64 of the whole value;
//   - the value inside a larger payload that was base64- or hex-encoded as a whole (btoa(JSON.stringify({…})));
//   - one character per request: each typed character going out alone, within 1.5 s of being typed (a key logger);
//   - in pieces: consecutive runs of the typed text, each a value on its own in a separate request (a key logger that buffers);
//   - as character codes: the value's code points written out, comma-separated ([120,81,55…] or "120,81,55…");
//   - as a key log: the keys a logger saw (KeyboardEvent.key), as an array of keys or of {key} objects, a list, or one string
//     with key names written into it; key names such as Shift are left out and Backspace applied (payloadViews in lib/case-model.js; the finding says so);
//   - as a key log of physical keys (KeyboardEvent.code names or keyCode and which numbers): such a log holds no letter case, and a
//     shifted symbol is the key it is on, so the value is compared folded the same way, on a US layout (the finding says so);
//   - written backwards (the payload, or a base64 run; a value read backwards only when it has 8 characters or more), and two levels deep (base64 of base64, hex of base64);
//   - with its letters shifted (ROT13, another Caesar shift, ROT47), and XOR-encoded with a repeating key of up to 16 bytes that
//     the recorder works out from the value itself (raw, in a JSON string, or inside base64 or hex); whole values only;
//   - inside a gzip- or zlib-compressed body or binary frame (decoded by app/body-decoder.js, fed here as its own payload);
//   - a hash of the value (SHA-256, SHA-1 or MD5, as typed or trimmed and lower-cased), for sensitive and ordinary fields alike.
//     Ordinary fields are fed here for this check only: their plain text is in the journal and matched from there, by the model
//     (lib/case-model.js deriveDataFlows), which reads payloads with the same views.
//
// Pure logic, no Electron: main.js feeds it and records what it returns.

const MIN_PREFIX = 6;          // a partial value must match at least this many characters to count
const RECENT_MS = 15000;       // outgoing payloads kept briefly, so a probe that arrives after the request is still matched
const MAX_RECENT = 300;
// Payloads that can stand for one key (short ones, and the last part of an address path) are also kept in a list of their
// own, so a page that makes hundreds of requests a second does not push a key logger's requests out of memory before four of them
// are there (the 300 above then hold a quarter of a second of traffic).
const MAX_KEY_PAYLOADS = 4000; const KEY_PAYLOAD_CHARS = 4096; const KEY_PAYLOAD_MS = 120000;
/** A time the page or the browser gave (when a key was pressed, when a request was sent), used only when it is plausible: not after
 *  now, and not more than two minutes before. The recorder can get to a DevTools event long after the request was sent (up to 56 s
 *  on a page flooding requests); the timing rules go by the time of sending. */
/** A value that can stand for one key, as keyMatches reads it: the character itself, its code point in decimal, or a KeyboardEvent.code
 *  (KeyQ, Digit4). Anything short used to count, and the Content-Type header of every request of a busy page ("UTF-8")
 *  filled the list of one-key payloads. */
function oneKeyAtom(a) { return a.length <= 2 || (a.length <= 7 && /^(?:[0-9]{2,7}|Key[A-Z]|Digit[0-9])$/.test(a)); }
function givenTime(t, now) { const n = Number(t); return Number.isFinite(n) && n > now - 120000 && n <= now + 2000 ? n : 0; }
const MAX_REPORTS_PER_FIELD_HOST = 25;
const PER_KEY_MIN = 4;         // consecutive characters, each found alone in its own payload, before "one character per request" is reported
const PER_KEY_WINDOW_MS = 1500;
const CIPHER_MS = 600000;      // the output of a Web Crypto encrypt call that held typed text is looked for in what leaves for 10 minutes
const MAX_CIPHERS = 100;
const ADDRESS_MIN = 8;         // a typed value must be at least this long before a whole path segment or host label equal to it counts
function b32(text) { const A = 'abcdefghijklmnopqrstuvwxyz234567'; const bytes = Buffer.from(text, 'utf8'); let bits = 0, v = 0, out = ''; for (const x of bytes) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += A[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += A[(v << (5 - bits)) & 31]; return out; }
/** The forms a typed value takes as a whole path segment ("path") or a host-name label ("host", compared without case). */
function addressForms(value) {
  const path = new Map(); const host = new Map(); const add = (m, k, enc) => { if (k && !m.has(k)) m.set(k, enc); };
  add(path, value, 'as written'); const bb = Buffer.from(value, 'utf8'); add(path, bb.toString('base64').replace(/=+$/, ''), 'base64'); add(path, bb.toString('base64url'), 'base64url');
  add(path, bb.toString('hex'), 'hex'); add(path, bb.toString('hex').toUpperCase(), 'hex');
  add(host, value.toLowerCase(), 'as written (letters compared without case)'); add(host, bb.toString('hex'), 'hex'); add(host, b32(value), 'base32');
  return { path, host };
}

const crypto = require('node:crypto');
const { codeIn, digitRuns, namedPairs, strongCode } = require('./code-boxes');
const HASH_ALGS = [['SHA-256', 'sha256'], ['SHA-1', 'sha1'], ['MD5', 'md5']];
const MIN_HASHED = 5;          // shorter values hash to too few possibilities to say anything
function hashesOf(value) {
  const out = []; const norms = [['as typed', value]]; const low = value.trim().toLowerCase(); if (low !== value) norms.push(['trimmed and lower-cased', low]);
  for (const [name, alg] of HASH_ALGS) for (const [norm, v] of norms) { try { out.push({ algorithm: name, normalised: norm, hex: crypto.createHash(alg).update(v, 'utf8').digest('hex') }); } catch (_) { /* algorithm unavailable */ } }
  return out;
}
function b64(text) { try { return Buffer.from(text, 'utf8').toString('base64').replace(/=+$/, ''); } catch (_) { return ''; } }
/** The address a finding names: without query or fragment, and with the path or host withheld when it holds the value, an encoding of
 *  it, or its first characters: a match can be of the first six characters or more of a value, so a path or host label that
 *  carries those would put them in the finding. extra: other texts the address must not show (the hex of a hash that was matched). */
function safeAddress(url, value, extra) {
  const raw = String(url || ''); const base = raw.split(/[?#]/)[0]; const more = (Array.isArray(extra) ? extra : []).filter((x) => x && String(x).length >= 8).map((x) => String(x).toLowerCase());
  if ((!value || value.length < 4) && !more.length) return { url: base.slice(0, 500), host: hostOf(raw) };
  let u; try { u = new URL(raw); } catch (_) { return { url: base.slice(0, 500), host: hostOf(raw) }; }
  const v = value && value.length >= 4 ? value : ''; const f = v ? addressForms(v) : { path: new Map(), host: new Map() };
  // the forms as a whole, and the start of each: six characters of the value as written, eight of an encoding of it
  const head = (x, n) => (x.length > n ? x.slice(0, n) : x);
  const pathForms = v ? [v, encodeURIComponent(v), head(v, 6), head(encodeURIComponent(v), 6)].concat([...f.path.keys()].map((x) => head(x, 8))).filter((x) => x && x.length >= 4) : [];
  const hostForms = v ? [...f.host.keys()].map((x, i) => head(x, i === 0 ? 6 : 8)).filter((x) => x.length >= 4) : [];
  const lowHost = u.hostname.toLowerCase(); let path = u.pathname; try { path = decodeURIComponent(u.pathname); } catch (_) { /* keep it encoded */ }
  const lowPath = path.toLowerCase(); const rawLow = u.pathname.toLowerCase();
  const inHost = hostForms.some((x) => lowHost.includes(x)) || more.some((x) => lowHost.includes(x));
  const inPath = pathForms.some((x) => path.includes(x) || u.pathname.includes(x) || lowPath.includes(x.toLowerCase())) || more.some((x) => lowPath.includes(x) || rawLow.includes(x));
  if (!inHost && !inPath) return { url: base.slice(0, 500), host: u.hostname };
  if (inHost) { const site = siteOfHost(u.hostname); const safeSite = site && !hostForms.concat(more).some((x) => site.toLowerCase().includes(x)) ? site : ''; return { url: u.protocol + '//[host withheld: it holds the value or its first characters]', host: safeSite || '[withheld: the host name holds the value or its first characters]' }; }
  return { url: u.protocol + '//' + u.host + '/[path withheld: it holds the value or its first characters]', host: u.hostname };
}
function siteOfHost(h) { try { return require('../lib/case-model').siteOf(h); } catch (_) { return ''; } }
/** The address with its query dropped and the last part of its path withheld (it carried a typed character). */
function pathDir(url) { try { const u = new URL(String(url || '')); return u.pathname.replace(/[^/]*$/, ''); } catch (_) { return ''; } }
function withoutPathKey(url) { try { const u = new URL(String(url || '')); const segs = u.pathname.split('/'); segs[segs.length - 1] = '[withheld]'; return (u.origin + segs.join('/')).slice(0, 500); } catch (_) { return ''; } }
/** The output of an encrypt call as a page would write it into text: base64 (padding left out, from whole 3-byte groups, so a cut
 *  output still gives a prefix of what was sent), base64url and hex. At least 8 bytes, so a short output cannot match by chance. */
/** What an encrypt call was given, when it is a page's content: an HTML document, a serialized page tree (rrweb's full
 *  snapshot and the like: childNodes with tagName) or session-replay events (rrweb incremental events). Read from the first 64 KiB. */
function pageContentKind(text) {
  if (typeof text !== 'string' || text.length < 256) return null;
  const head = text.slice(0, 65536); const low = head.slice(0, 8192).toLowerCase();
  if (low.includes('<!doctype html') || low.includes('<html>') || low.includes('<html ') || (low.includes('<body') && low.includes('</body'))) return 'an HTML document';
  if (head.includes('"childNodes":[') && head.includes('"tagName":')) return 'a serialized page tree (DOM)';
  let n = 0; for (let i = head.indexOf('"type":3,'); i >= 0 && n < 3; i = head.indexOf('"type":3,', i + 1)) if (head.slice(i, i + 80).includes('"source":')) n += 1;
  return n >= 3 ? 'session-replay events' : null;
}
function cipherForms(buf) {
  if (!buf || buf.length < 8) return [];
  const whole = buf.subarray(0, buf.length - (buf.length % 3)); const b = whole.toString('base64').replace(/=+$/, '');
  return [['base64', b], ['base64url', b.replace(/\+/g, '-').replace(/\//g, '_')], ['hex', buf.toString('hex')]].filter(([, x]) => x.length >= 16);
}
/** The output as the bytes it is, for a body or binary frame sent as it came out of the call (at least 16 bytes; the first 4096
 *  are enough to tell it apart). */
function cipherRaw(buf) { return buf && buf.length >= 16 ? Buffer.from(buf.subarray(0, 4096)) : null; }
const MAX_RECENT_BYTES = 65536;
function hostOf(url) { try { return new URL(url).hostname; } catch (_) { return ''; } }
function endpointOf(url) { try { const u = new URL(url); return u.host + u.pathname; } catch (_) { return ''; } }

function printable(t) {
  if (!t) return false; const chars = [...t]; let ok = 0;
  for (const ch of chars) { const c = ch.codePointAt(0); if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127 && c !== 0xfffd)) ok += 1; }
  return ok / chars.length >= 0.9;
}

// The payload views (base64 and hex runs, base64 written backwards, two levels deep, the payload written backwards, key logs) are
// lib/case-model.js's payloadViews, so the live match and the model's match of ordinary typed text read payloads the same way.
const { payloadViews, foldKeys, substitutedIn, xorIn, pathKey, PAYLOAD_VIEW_REWRITTEN: REWRITTEN } = require('../lib/case-model');
function decodedViews(text) { return payloadViews(text); }

/** Short values a payload carries on their own: query and form values, JSON leaves, or a short frame as a whole. */
function atomsOf(text) {
  const atoms = []; const t = String(text || '').slice(0, 65536);
  const push = (v) => { if (v !== undefined && v !== null && typeof v !== 'object') { const x = String(v); if (x.length && x.length <= 16) atoms.push(x); } };
  const leaves = (o, d) => { if (d > 4 || atoms.length > 200) return; if (o && typeof o === 'object') { for (const k of Object.keys(o).slice(0, 60)) leaves(o[k], d + 1); } else push(o); };
  const json = (x) => { const y = x.trim(); if (!/^[[{]/.test(y)) return false; try { leaves(JSON.parse(y), 0); return true; } catch (_) { return false; } };
  if (json(t)) return atoms;
  const q = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? (t.split('?')[1] || '').split('#')[0] : t.replace(/^\?/, ''); // a whole address (beacon): its query
  if (/^[^\s=&]{1,64}=[^&]*(&[^\s=&]{1,64}=[^&]*)*$/.test(q)) {
    for (const pair of q.split('&').slice(0, 200)) { const v = pair.slice(pair.indexOf('=') + 1); let d = v; try { d = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (_) { /* keep raw */ } if (!json(d)) push(d); }
    return atoms;
  }
  // a bare query (/f?a, /f?%40: one value, no name): the value without its "?", and decoded, so an escaped character is the character
  if (q.length && q.length <= 16 && !q.includes('=') && !q.includes('&')) { push(q); if (/%[0-9a-f]{2}|[+]/i.test(q)) { try { push(decodeURIComponent(q.replace(/\+/g, ' '))); } catch (_) { /* not URL-encoded */ } } }
  if (t.trim().length <= 16) push(t.trim());
  return atoms;
}

/** A payload atom stands for typed character c: the character itself, its code point, or its KeyboardEvent.code. */
function keyMatches(c, atom) {
  if (atom === c || atom === String(c.codePointAt(0))) return true;
  // letters in either case: loggers read e.key (case as typed), e.code (KeyQ) or the legacy keyCode (always the capital's code)
  if (/^[a-z]$/i.test(c) && (atom.toLowerCase() === c.toLowerCase() || atom === String(c.toUpperCase().codePointAt(0)) || atom === String(c.toLowerCase().codePointAt(0)))) return true;
  if (/^[a-z]$/i.test(c) && atom === `Key${c.toUpperCase()}`) return true;
  if (/^[0-9]$/.test(c) && atom === `Digit${c}`) return true;
  return false;
}

/** The value's code points, comma-separated: what String.fromCharCode-style loggers send. */
function codes(p) { const out = []; for (let i = 0; i < p.length; i++) out.push(p.charCodeAt(i)); return out.join(','); } // UTF-16 units, as String.fromCharCode loggers send (and as lib/case-model.js counts)
/** The codes as whole numbers: no digit just before or after, spaces allowed after each comma. */
// necessary for any codes match: the first codes, comma-joined, in the text with whitespace removed (one pass, cached for the last text)
let lastText = null; let lastFlat = ''; let lastSep = '';
// Codes joined by another single separator (a space, - | ; . / _) read as if comma-joined
function codesMayHold(text, prefix) { if (text !== lastText) { lastText = text; lastFlat = text.replace(/\s+/g, ''); lastSep = /[0-9][ \t;|.\/_-]+[0-9]/.test(text) ? text.replace(/([0-9])[ \t]*[;|.\/_ \t-][ \t]*(?=[0-9])/g, '$1,').replace(/\s+/g, '') : ''; } const c = codes(prefix); return lastFlat.includes(c) || (lastSep !== '' && lastSep.includes(c)); }
function codesFound(text, c) { const first = c.split(',')[0]; if (!text.includes(first)) return false; if (new RegExp(`(^|[^0-9,\\s])\\s*${c.split(',').join(',\\s*')}\\s*(?![0-9,])`).test(text)) return true; const SEP = '(?:[ \\t]*[,;|.\\/_-][ \\t]*|[ \\t]+)'; return new RegExp(`(^|[^0-9,;|.\\/_\\s-])[ \\t]*${c.split(',').join(SEP)}(?![0-9]|${SEP}[0-9])`).test(text); } // the whole list: a run inside a longer list of codes does not count

/** Longest prefix of value (>= MIN_PREFIX, or the whole value when shorter) found in text, and how it was written there. */
function longestMatch(value, text) {
  if (!value || !text || value.length < 4) return null;
  const minK = Math.min(value.length, MIN_PREFIX);
  const url = (p) => { try { return encodeURIComponent(p); } catch (_) { return p; } };
  const forms = [
    ['as written', (p) => p, true],
    ['URL-encoded', url, url(value) !== value],
    ['form-encoded', (p) => url(p).replace(/%20/g, '+'), url(value).includes('%20')],
    ['as character codes', codes, codesMayHold(text, value.slice(0, minK)), codesFound]
  ];
  let best = null;
  for (const [encoding, enc, applies, found] of forms) {
    const has = found || ((t, x) => t.includes(x));
    if (!applies || (!found && !has(text, enc(value.slice(0, minK))))) continue; // a bounded form (codes) cannot be pre-checked with a prefix
    for (let k = value.length; k >= minK; k--) if (has(text, enc(value.slice(0, k)))) { if (!best || k > best.matched) best = { matched: k, encoding }; break; }
  }
  // base64 of a prefix is not a prefix of the base64 of the whole, so only the whole value is checked in that form
  if (!best && value.length >= 6) { const b = b64(value); if (b && text.includes(b)) best = { matched: value.length, encoding: 'base64' }; }
  return best;
}

/** longestMatch over the payload, then over text decoded out of it (a skimmer that sends btoa(JSON.stringify({…})) hides the value one level down). */
// a short value (under 8 characters, such as a 4-digit code) counts only as a whole token, with no letter or digit on either side:
// otherwise four digits are found inside any longer number
function tokenIn(hay, needle) { let at = hay.indexOf(needle); while (at >= 0) { const before = at > 0 ? hay.charAt(at - 1) : ''; const after = hay.charAt(at + needle.length); if (!/[A-Za-z0-9]/.test(before) && !/[A-Za-z0-9]/.test(after)) return true; at = hay.indexOf(needle, at + 1); } return false; }
function shortValueOk(value, text) { if (value.length >= 8) return true; const enc = (() => { try { return encodeURIComponent(value); } catch (_) { return value; } })(); return tokenIn(text, value) || tokenIn(text, enc) || tokenIn(text, enc.replace(/%20/g, '+')); }
/** A card number or IBAN whose spaces, dots or dashes differ between the field and what was sent (a checkout field adds a
 *  space every four digits; a skimmer sends the digits alone, the groups in an array or in several fields, or joined with dashes).
 *  Whole values only: 12 to 19 digits, or an IBAN (two letters, two digits, then 11 to 30 letters and digits). */
/** The whole value past the first 256 KiB of a payload, in the plain forms (as written, URL-encoded, form-encoded, base64).
 *  After Values of 8 characters or more only (in megabytes a short value turns up by chance, and the cut edge of
 *  the window is no token boundary); each distinct form searched once; a value absent as written is remembered for the payload, so a
 *  longer value typed after it is not searched again in the forms that keep prefixes (base64 does not); the wording says whether the
 *  match starts past the mark or reaches past it from before. */
const FAR_OVERLAP = 1024; const FAR_TAIL = 8388608; const FAR_BUDGET = 2 * (FAR_TAIL + FAR_OVERLAP); // characters of tail kept in all, across recent payloads: two whole tails
// where a match in the tail lies: past the 256 KiB mark, reaching past it from before, or (a form no view of the first 256 KiB reads,
// such as base64 glued between letters) wholly before it, when the plain encoding is given
function farWhere(at, len) { return at >= FAR_OVERLAP ? ', past the first 256 KiB of the payload' : at + len > FAR_OVERLAP ? ', reaching past the first 256 KiB of the payload' : ''; }
function farMatch(value, r) {
  const far = r && r.far; if (!value || value.length < 8 || !far) return null;
  let urlOk = true; const url = (p) => { try { return encodeURIComponent(p); } catch (_) { urlOk = false; return p; } }; // a lone surrogate: no URL-encoded form, and no miss remembered (a longer value may complete the pair)
  if (!r.farMiss) r.farMiss = []; const missed = r.farMiss.some((m) => value.startsWith(m));
  const forms = []; const add = (enc, f, keepsPrefix) => { if (f && !forms.some((x) => x[1] === f) && !(keepsPrefix && missed)) forms.push([enc, f]); };
  add('as written', value, true); add('URL-encoded', url(value), true); add('form-encoded', url(value).split('%20').join('+'), true); add('base64', b64(value), false);
  for (const [encoding, f] of forms) { const at = far.indexOf(f); if (at >= 0) return { matched: value.length, encoding: encoding + farWhere(at, f.length) }; }
  if (r.farMiss.length < 64 && !missed && urlOk) r.farMiss.push(value);
  return null;
}
function separatorsIn(value, r) {
  const compact = value.split('').filter((c) => c !== ' ' && c !== '-' && c !== '.').join('');
  const digits = /^[0-9]{12,19}$/.test(compact); const iban = /^[A-Za-z]{2}[0-9]{2}[A-Za-z0-9]{11,30}$/.test(compact);
  if (!digits && !iban) return null;
  const texts = [r.text].concat((r.views || []).filter((v) => !v.fold).map((v) => v.text));
  if (compact !== value) for (const t of texts) if (t.includes(compact) || (iban && t.toUpperCase().includes(compact.toUpperCase()))) return { matched: value.length, encoding: 'with the spaces or dashes of the typed text left out' };
  if (digits) for (const t of texts) { const runs = t.match(/[0-9]+/g); if (runs && runs.length > 1 && runs.join('').includes(compact)) return { matched: value.length, encoding: 'as groups of its digits with other characters between them' }; }
  return null;
}
// the address of a request that carried a code: scheme, host and path, without the query, and without any path part that holds a digit
// (a code can ride in the path; the request event keeps the full address)
function codeAddress(url) { const m = /^([a-z][a-z0-9+.-]*:\/\/[^\/?#]*)([^?#]*)/i.exec(String(url || '')); if (!m) return ''; return m[1] + m[2].split('/').map((seg) => (/[0-9]/.test(seg) ? '[withheld]' : seg)).join('/'); }
// the page hook's hash of a storage or cookie value (app/page-hooks.js fnv): two 32-bit FNV-1a halves, as 16 hex characters
function fnvPair(str) { let h1 = 0x811c9dc5; let h2 = 0x01000193; const t = String(str); for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ (c >> 8 | c), 0x01000193) >>> 0; } return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'); }
function ordinaryFollowed(v) { const s = String(v || ''); return s.length >= 16 || (s.length >= 8 && /[^A-Za-z]/.test(s)); }
// the value with no letter or digit on either side
function standsWhole(text, v) { let at = text.indexOf(v); while (at >= 0) { const b = at > 0 ? text[at - 1] : ''; const a = text[at + v.length] || ''; if (!/[A-Za-z0-9]/.test(b) && !/[A-Za-z0-9]/.test(a)) return true; at = text.indexOf(v, at + 1); } return false; }
function matchPayload(value, r) {
  let direct = longestMatch(value, r.text); if (direct && direct.matched === value.length && direct.encoding !== 'as character codes' && !shortValueOk(value, r.text)) direct = null;
  if (direct && direct.matched === value.length) return direct;
  if (!r.views) r.views = decodedViews(r.text);
  let best = direct; let folded;
  for (const v of r.views) {
    // a view that rewrote the text (key names left out, written backwards) counts only for the whole value: part of the value
    // could otherwise be made by the rewriting itself
    // a log of physical keys is compared with the value folded as such a log shows it (no letter case, shifted symbols as their keys)
    if (v.fold) { if (folded === undefined) folded = foldKeys(value); if (folded && folded.length >= MIN_PREFIX && v.text.includes(folded) && (!best || value.length > best.matched)) best = { matched: value.length, encoding: v.encoding }; continue; }
    if (value.length < 8 && /backwards|joined/.test(v.encoding)) continue; // A short value is never stitched from separate values // A short value in text read backwards is a number's reverse by chance (a value read forwards inside reversed base64 still counts)
    const m = longestMatch(value, v.text); if (m && m.matched < value.length && REWRITTEN.test(v.encoding)) continue;
    if (m && m.matched === value.length && m.encoding !== 'as character codes' && !shortValueOk(value, v.text)) continue;
    if (m && (!best || m.matched > best.matched)) best = { matched: m.matched, encoding: m.encoding === 'as written' ? v.encoding : `${m.encoding}, ${v.encoding}` }; }
  // the whole value with its letters shifted, or XOR-encoded with a short repeating key (lib/case-model.js; whole values only)
  if ((!best || best.matched < value.length) && r.far) { const fm = farMatch(value, r); if (fm) return fm; }
  if (!best || best.matched < value.length) { const sep = separatorsIn(value, r); if (sep) return sep; const enc = substitutedIn(value, r.text, r.views) || xorIn(value, r.text); if (enc) return { matched: value.length, encoding: enc }; }
  return best;
}

/**
 * The longest run of the value, from its first character, that later payloads carry in order as values on their own (atoms).
 * list: one host's payloads in time order, each { at, atoms }. keyTimes (optional): when each character was typed; a piece
 * cannot leave before its last character was typed. Single characters count only with key times, within 1.5 s (per key).
 * At least two pieces, one of two or more characters, and MIN_PREFIX characters in all. Letters compare without case.
 */
function piecesOf(value, list, keyTimes) {
  const lv = value.toLowerCase(); let best = null;
  for (let s = 0; s < list.length; s++) {
    let p = 0; let pieces = 0; let longest = 0; let caseDiffers = false; let last = null;
    for (let j = s; j < list.length && p < value.length; j++) {
      const r = list[j]; let hit = '';
      for (const a of r.atoms) {
        const t = String(a); if (t.length <= hit.length || t.length > value.length - p || lv.substr(p, t.length) !== t.toLowerCase()) continue;
        const lastAt = keyTimes ? keyTimes[p + t.length - 1] : undefined;
        if (lastAt !== undefined && r.at < lastAt - 50) continue;
        if (t.length === 1 && (lastAt === undefined || r.at - lastAt > PER_KEY_WINDOW_MS)) continue;
        hit = t;
      }
      if (!hit) { if (j === s) break; continue; }
      if (hit !== value.substr(p, hit.length)) caseDiffers = true;
      p += hit.length; pieces += 1; if (hit.length > longest) longest = hit.length; last = r;
    }
    if (pieces >= 2 && longest >= 2 && p >= MIN_PREFIX && (!best || p > best.matched)) best = { matched: p, pieces, caseDiffers, last };
  }
  return best;
}

/** What Chromium reported as the request's initiator (type and address without query), when the payload came from a request. */
function initiatorOf(r) { const i = r && r.initiator; if (!i || typeof i !== 'object' || !i.type) return null; const u = typeof i.url === 'string' ? i.url.split(/[?#]/)[0].slice(0, 300) : ''; return { type: String(i.type).slice(0, 20), url: u || undefined }; }
/** What an entry is, for a note: a field's value, or a run of keys that gave no input event, kept by the page preload in memory. */
function heldAs(entry) { return entry.keyRun ? (entry.sensitive !== false ? '(keys the recorder does not keep)' : '(the keys are in the journal)') : entry.sensitive !== false ? '(a field whose value the recorder does not keep)' : '(an ordinary field: its value is in the journal)'; }
class SecretWatch {
  constructor() { this.fields = new Map(); this.recent = []; this.recentStored = []; this.submits = new Map(); this.reported = new Map(); this.ciphers = []; this.groups = new Map(); this.runsSeen = new Map(); this.recentKeys = []; }

  /** A sensitive field's current value, from the page preload. Returns findings for payloads already seen. */
  note(tabId, probe) {
    if (!tabId || !probe || typeof probe.value !== 'string' || !probe.value.length) return [];
    const label = String(probe.label || 'a field').slice(0, 80);
    const key = `${tabId}|${label}`;
    const value = probe.value.slice(0, 256); const prev = this.fields.get(key); const now = Date.now(); const at = givenTime(probe.at, now) || now; /* when the page preload read the value, else when the probe got here */
    // one character added at the end: remember when, for matching payloads that carry one character each
    const keys = prev && value.length === prev.value.length + 1 && value.startsWith(prev.value) ? prev.keys.concat({ c: value.slice(-1), at }).slice(-128) : value.length === 1 ? [{ c: value, at }] : [];
    const sensitive = probe.sensitive !== false;
    const entry = { tabId, label, value, pageUrl: String(probe.pageUrl || '').slice(0, 2000), at, since: prev && prev.value && value.startsWith(prev.value.slice(0, 1)) ? prev.since : at, keys, sensitive, keyRun: probe.keyRun === true || undefined, hashes: value.length >= MIN_HASHED ? hashesOf(value) : [] };
    this.fields.delete(key); this.fields.set(key, entry);
    if (this.fields.size > 200) this.fields.delete(this.fields.keys().next().value);
    this.recent = this.recent.filter((r) => now - (r.seen || r.at) < RECENT_MS);
    const found = [];
    for (const r of this.recent) if (r.tabId === tabId && !r.keyOnly) { if (sensitive && value.length >= 4) { const f = this.match(entry, r); if (f) found.push(f); } const hf = this.hashMatch(entry, r); if (hf) found.push(hf); }
    if (sensitive) { const pk = this.perKey(entry); if (pk) found.push(pk); const pc = this.pieces(entry); if (pc) found.push(pc); }
    if (sensitive && value.length >= ADDRESS_MIN) for (const r of (this.recentAddr || [])) if (r.tabId === tabId && now - r.at < RECENT_MS) for (const f of this.addressMatch(r, entry)) found.push(f);
    this.recentStored = this.recentStored.filter((r) => now - r.at < RECENT_MS); for (const r of this.recentStored) if (r.tabId === tabId) { const sf = this.storedFinding(entry, r); if (sf) found.push(sf); }
    return found;
  }

  submitted(tabId) { if (tabId) this.submits.set(tabId, Date.now()); }

  /**
   * The characters of a row of one-character boxes (a one-time code or PIN), from the page preload, in memory only.
   * probe: { group_id, label, chars: [...], entered: [...], names: [...], pageUrl }. The joined code is looked for once every box
   * holds a character, by the rules of app/code-boxes.js (whole code only). Returns findings for payloads already seen.
   */
  noteGroup(tabId, probe) {
    // kind 'keypad': the characters of the keys clicked on an on-screen keypad, in order; a code once four are held
    const keypad = probe.kind === 'keypad';
    if (!tabId || !probe || !Array.isArray(probe.chars) || (keypad ? probe.chars.length > 64 : probe.chars.length < 4 || probe.chars.length > 8)) return [];
    const chars = probe.chars.map((c) => String(c || '').slice(0, 8)); const key = `${tabId}|${String(probe.group_id || '').slice(0, 260)}`; const prev = this.groups.get(key); const now = Date.now(); const at = givenTime(probe.at, now) || now;
    const filled = chars.filter((c) => c).length; const complete = keypad ? chars.length >= 4 && filled === chars.length : filled === chars.length; const code = complete ? chars.join('') : ''; /* every box holds something: usually one character each; a row of short boxes (a card number in four) joins the same way */
    const entered = Array.isArray(probe.entered) ? probe.entered.map(Boolean) : chars.map(() => false);
    const g = { keypad, tabId, key, label: String(probe.label || `a code in ${chars.length} boxes`).slice(0, 80), size: chars.length, chars, code, names: (Array.isArray(probe.names) ? probe.names : []).map((n) => String(n || '').slice(0, 80)), entered, pageUrl: String(probe.pageUrl || '').slice(0, 2000), at, since: prev && prev.filled > 0 && filled > 0 ? prev.since : at, filled, value: code, sensitive: true,
      /* When each box got the character it holds (as the probes report it: within about 0.1 s of the key), and the hashes of the whole code */ times: chars.map((c, i) => (c ? (prev && prev.times && prev.chars[i] === c && prev.times[i] ? prev.times[i] : at) : 0)), hashes: code.length >= MIN_HASHED ? hashesOf(code) : [] };
    this.groups.delete(key); this.groups.set(key, g); if (this.groups.size > 200) this.groups.delete(this.groups.keys().next().value);
    if (!code || (prev && prev.code === code)) return [];
    // the same digits sent from this tab before the first box held a character: a later request with them does not show that the typed code left
    const seen = this.runsSeen.get(tabId); g.sentBefore = Boolean(seen && seen.has(code) && seen.get(code) < g.since);
    this.recent = this.recent.filter((r) => now - (r.seen || r.at) < RECENT_MS); const found = [];
    for (const r of this.recent) if (!r.keyOnly && r.at >= g.since - 50) { const f = this.groupMatch(g, r); if (f) found.push(f); const hf = this.groupHash(g, r); if (hf) found.push(hf); }
    for (const f of this.perBox(g)) found.push(f);
    return found;
  }

  groupMatch(g, r) {
    if (!g.code || g.sentBefore) return null;
    if (!r.codeCache) r.codeCache = {}; let how = codeIn(r.text, g, r.codeCache); let via = '';
    if (!how) { if (!r.views) r.views = decodedViews(r.text); if (!r.viewCodeCaches) r.viewCodeCaches = r.views.map(() => ({})); for (let i = 0; i < r.views.length && !how; i++) { const v = r.views[i]; if (v.fold || REWRITTEN.test(v.encoding)) continue; how = codeIn(v.text, g, r.viewCodeCaches[i]); if (how) via = v.encoding; } }
    if (!how) return null;
    const host = hostOf(r.url); const rk = `${g.key}|${host}|${r.where}|code`; const prior = this.reported.get(rk) || { count: 0, refs: new Set() };
    if (prior.refs.has(r.refEventId) || prior.count >= MAX_REPORTS_PER_FIELD_HOST) return null; prior.count += 1; prior.refs.add(r.refEventId); this.reported.set(rk, prior);
    const submitAt = this.submits.get(g.tabId) || 0; const typed = g.entered.filter(Boolean).length; const other = r.tabId !== g.tabId;
    return {
      kind: 'code-boxes', tab_id: g.tabId, field_label: g.label, value_length: g.code.length, matched_chars: g.code.length, whole_value: true, encoding: (g.keypad ? how.replace('the boxes joined', 'the characters joined') : how) + (via ? `, ${via}` : ''), where: r.where,
      code_boxes: g.keypad ? undefined : g.size, boxes_entered_by_input: g.keypad ? undefined : typed, keypad_keys: g.keypad ? g.code.length : undefined, request_tab_id: other ? r.tabId : undefined, page_host: hostOf(g.pageUrl) || undefined, same_site: host && hostOf(g.pageUrl) ? siteOfHost(host) === siteOfHost(hostOf(g.pageUrl)) : undefined,
      url: codeAddress(r.url), host: host || undefined, ref_event_id: r.refEventId || undefined, before_submit: !(submitAt && submitAt >= g.at - 60000 && submitAt <= r.at), occurrence: prior.count,
      note: g.keypad ? `The ${g.code.length} characters of the keys clicked on an on-screen keypad, in the order clicked (kept in memory only: the journal does not say which keys), appeared ${r.where}${host ? ` of a request to ${host}` : ''}: ${how.replace('the boxes joined', 'the characters joined')}${via ? `, ${via}` : ''}.${other ? ` The request came from another tab (${r.tabId}).` : ''} This event does not hold the characters, only their number; the request it cites is journaled as it was sent.` : `The ${g.size} characters in ${g.label} (boxes whose values the recorder does not keep) appeared ${r.where}${host ? ` of a request to ${host}` : ''}: ${how}${via ? `, ${via}` : ''}. ${typed === g.size ? 'Each box got its character by an input event from the keyboard or a paste.' : `${typed} of the ${g.size} boxes got their character by an input event from the keyboard or a paste; the page's script set the others (as a page does when it spreads a pasted code over the boxes).`}${other ? ` The request came from another tab (${r.tabId}).` : ''} This event does not hold the code, only its length; the request it cites is journaled as it was sent.`
    };
  }

  /** A hash of a group's whole code (a row of boxes, or the keys of a keypad) in a payload: typed-value-hash-sent. */
  groupHash(g, r) {
    if (!g.code || !g.hashes || !g.hashes.length || r.keyOnly) return null; const f = this.hashMatch(g, r); if (!f) return null;
    f.code_boxes = g.keypad ? undefined : g.size; f.keypad_keys = g.keypad ? g.code.length : undefined; if (r.tabId !== g.tabId) f.request_tab_id = r.tabId;
    f.note = `The ${f.algorithm} hash of the ${g.code.length} characters ${g.keypad ? 'of the keys clicked on an on-screen keypad, in the order clicked' : `in ${g.label} (boxes whose values the recorder does not keep)`} appeared ${r.where}${f.host ? ` of a request to ${f.host}` : ''}. Neither the hash nor the code is kept in this event; the request it cites is journaled as it was sent.`;
    return f;
  }

  /**
   * A code in boxes sent one character per request (a key logger on a one-time-code page sends each key as it is pressed).
   * A single digit is in a third of all payloads (measured), so this is far narrower than the rule for a field: the whole
   * code only, a strong one (six characters or more, not a weak pattern: a counter or a box index beside the keys gives 123456 or
   * 012345, a constant gives 444444), every box's character carried in its own request to one address, each as the value of the
   * same name (or each as the last part of the address path under one directory), within 1.5 s of its box being filled, in the
   * order the boxes were filled. Returns findings (kind code-boxes, per_box), each citing the requests.
   */
  perBox(g) {
    if (g.keypad || !g.code || g.sentBefore || !g.times || !strongCode(g.code) || g.chars.some((c) => c.length !== 1) || g.times.some((t) => !t)) return [];
    const order = g.chars.map((c, i) => ({ c, at: g.times[i], i })).sort((a, b) => a.at - b.at || a.i - b.i); if (Date.now() - order[order.length - 1].at > 30000) return []; /* long after the last box was filled no payload can be within its window */
    const t0 = order[0].at - PER_KEY_WINDOW_MS; const t1 = order[order.length - 1].at + PER_KEY_WINDOW_MS; const lists = new Map();
    const put = (key, item) => { let l = lists.get(key); if (!l) { if (lists.size >= 400) return; l = []; lists.set(key, l); } if (l.length < 200) l.push(item); };
    for (const r of this.recentKeys) { if (r.tabId !== g.tabId || r.at < t0 || r.at > t1) continue;
      if (r.keyOnly) { if (r.text.length === 1) put(`${hostOf(r.url)}${pathDir(r.url)}|path|`, { r, c: r.text }); continue; }
      if (!r.boxPairs) r.boxPairs = r.text.length <= 65536 ? namedPairs(r.text[0] === '?' ? r.text.slice(1) : r.text).filter((p) => p[0] && p[1].length === 1).slice(0, 40) : [];
      for (const [name, value] of r.boxPairs) put(`${endpointOf(r.url)}|name|${name}`, { r, c: value }); }
    const found = [];
    for (const [key, list] of lists) { if (list.length < order.length) continue; list.sort((a, b) => a.r.at - b.r.at); /* by when each was sent; payloads sent in the same millisecond stay in the order they got here */ const refs = new Set(); let from = 0; const hits = []; /* the list is in the order the payloads reached the recorder: each box's request must come after the one before it */
      for (const k of order) { let at = -1; for (let j = from; j < list.length; j++) { const x = list[j]; if (!(x.r.refEventId && refs.has(x.r.refEventId)) && x.c === k.c && Math.abs(x.r.at - k.at) <= PER_KEY_WINDOW_MS) { at = j; break; } } if (at < 0) break; const hit = list[at]; from = at + 1; if (hit.r.refEventId) refs.add(hit.r.refEventId); hits.push(hit.r); }
      if (hits.length !== order.length) continue;
      const rk = `${g.key}|${key}|${g.since}|per-box`; if (this.reported.has(rk)) continue; this.reported.set(rk, true);
      const last = hits[hits.length - 1]; const inPath = /\|path\|$/.test(key); const name = inPath ? '' : key.slice(key.indexOf('|name|') + 6); const shown = /^[A-Za-z_][A-Za-z0-9_.\-\[\]]{0,39}$/.test(name) ? `"${name}"` : 'one name';
      const how = inPath ? 'as the last part of the address path' : `as the value of ${shown}`; const host = hostOf(last.url); const submitAt = this.submits.get(g.tabId) || 0; const typed = g.entered.filter(Boolean).length;
      found.push({ kind: 'code-boxes', per_box: true, tab_id: g.tabId, field_label: g.label, value_length: g.code.length, matched_chars: g.code.length, whole_value: true, encoding: `one box per request, ${how}`, where: last.where,
        code_boxes: g.size, boxes_entered_by_input: typed, page_host: hostOf(g.pageUrl) || undefined, same_site: host && hostOf(g.pageUrl) ? siteOfHost(host) === siteOfHost(hostOf(g.pageUrl)) : undefined,
        url: inPath ? codeAddress(withoutPathKey(last.url)) : codeAddress(last.url), host: host || undefined, ref_event_id: last.refEventId || undefined, request_event_ids: hits.map((r) => r.refEventId).filter(Boolean).slice(0, 8), before_submit: !(submitAt && submitAt >= g.at - 60000 && submitAt <= last.at), occurrence: 1,
        note: `Each of the ${g.size} characters in ${g.label} (boxes whose values the recorder does not keep) went to ${host || 'an address'} on its own, one per request, ${how}, within 1.5 s of its box being filled and in the order the boxes were filled. ${typed === g.size ? 'Each box got its character by an input event from the keyboard or a paste.' : `${typed} of the ${g.size} boxes got their character by an input event from the keyboard or a paste; the page's script set the others.`} This event does not hold the code, only its length; the ${hits.length} requests it cites are journaled as they were sent.` }); }
    return found;
  }

  /** A value a script wrote to storage or a cookie: { tabId, kind: 'storage'|'cookie', store, key, text }. Returns typed-text-stored findings. */
  stored(item) {
    if (!item || !item.tabId || typeof item.text !== 'string' || item.text.length < 6) return [];
    const r = { ...item, text: item.text.slice(0, 262144), at: Date.now() }; this.recentStored.push(r); if (this.recentStored.length > MAX_RECENT) this.recentStored.shift();
    const found = []; for (const entry of this.fields.values()) if (entry.tabId === r.tabId) { const f = this.storedFinding(entry, r); if (f) found.push(f); } return found;
  }

  /** Whether a field's typed text is in a stored value, in any form outgoing payloads are read in; reported once per field, store and key, and once more when the whole value is there. */
  storedFinding(entry, r) {
    if (entry.value.length < MIN_PREFIX) return null; const m = matchPayload(entry.value, r); if (!m || m.matched < MIN_PREFIX) return null; const whole = m.matched === entry.value.length;
    const rk = `${entry.tabId}|${entry.label}|${r.kind}|${r.store}|${r.key}|stored`; const prior = this.reported.get(rk); if (prior && (prior.whole || !whole)) return null; this.reported.set(rk, { whole });
    const where = r.kind === 'cookie' ? `the cookie "${String(r.key).slice(0, 120)}"` : `${String(r.store).slice(0, 40)} key "${String(r.key).slice(0, 120)}"`;
    return { kind: 'stored', tab_id: entry.tabId, field_label: entry.label, key_run: entry.keyRun || undefined, sensitive: entry.sensitive, value_length: entry.value.length, matched_chars: m.matched, whole_value: whole, encoding: m.encoding, storage_kind: r.kind, store: String(r.store).slice(0, 40), key: String(r.key).slice(0, 120), page_url: entry.pageUrl || undefined, note: `${whole ? 'The text' : `The first ${m.matched} characters of the text`} typed into "${entry.label}" (${entry.value.length} characters) was written by a script to ${where} (${m.encoding}). The value is not kept.` };
  }

  /** An outgoing payload: { tabId, where, text, url, refEventId }. Returns findings. */
  /** Web Crypto: which typed sensitive values on this tab the input of an encrypt call holds, in any form outgoing payloads are read
   *  in (the input, decoded as UTF-8, is a payload that never left). In memory only; nothing here is kept beyond the matches. */
  encryptedInput(tabId, text) {
    if (!tabId || typeof text !== 'string' || text.length < 4) return [];
    const r = { text: text.slice(0, 65536) }; const out = [];
    for (const entry of this.fields.values()) if (entry.tabId === tabId && entry.sensitive && entry.value.length >= 4) { const m = matchPayload(entry.value, r); if (m && m.matched >= Math.min(entry.value.length, MIN_PREFIX)) out.push({ entry, m }); }
    // Text typed into an ordinary field too (its value is in the journal, but what an encrypt call turns it into cannot be
    // matched afterwards). The whole value only, as written, standing on its own, and only a value that is not a bare word: eight
    // characters or more with a digit, a space or a sign such as @ in it, or sixteen or more (a typed word such as username is also
    // a name in the JSON a page encrypts)
    for (const entry of this.fields.values()) if (entry.tabId === tabId && !entry.sensitive && ordinaryFollowed(entry.value) && standsWhole(r.text, entry.value)) out.push({ entry, m: { matched: entry.value.length, encoding: 'as written' } });
    return out;
  }

  /** An encrypt call whose input held typed text ({ tabId, matches, output: Buffer, algorithm, refEventId }): a typed-text-encrypted
   *  finding per field, and the output kept (as text forms, in memory, CIPHER_MS) to be looked for in what leaves. Payloads already
   *  seen are checked too, since the request can reach the recorder before the call does. */
  encrypted(call) {
    if (!call || !call.tabId || !Array.isArray(call.matches) || !call.matches.length) return [];
    const at = Date.now(); const alg = String(call.algorithm || '').slice(0, 40) || 'algorithm not reported';
    const api = typeof call.api === 'string' && call.api ? call.api.slice(0, 60) : null; const c = { tabId: call.tabId, matches: call.matches, algorithm: alg, api, forms: cipherForms(call.output).concat(call.outputAlt ? cipherForms(call.outputAlt) : []), raw: cipherRaw(call.output), refEventId: call.refEventId, outputBytes: call.outputBytes || (call.output ? call.output.length : 0), at };
    const found = call.matches.map(({ entry, m }) => { const whole = m.matched === entry.value.length; return { kind: 'encrypted', tab_id: entry.tabId, field_label: entry.label, key_run: entry.keyRun || undefined, sensitive: entry.sensitive !== false, value_length: entry.value.length, matched_chars: m.matched, whole_value: whole, encoding: m.encoding, algorithm: alg, output_bytes: c.outputBytes, ref_event_id: call.refEventId || undefined, page_url: entry.pageUrl || undefined, output_followed: c.forms.length > 0 || Boolean(c.raw), note: `${whole ? 'The text' : `The first ${m.matched} of ${entry.value.length} characters of the text`} typed into "${entry.label}" ${heldAs(entry)} went into ${api ? `a call to ${api}` : `a Web Crypto encrypt call (${alg})`} made by the page${m.encoding !== 'as written' ? `, ${m.encoding}` : ''}. The recorder read the call's input and output in memory and kept neither; ${c.forms.length || c.raw ? 'the output is looked for in what the page sends next.' : 'the output was too short to look for in what the page sends.'}` }; });
    if (c.forms.length || c.raw) { this.ciphers.push(c); if (this.ciphers.length > MAX_CIPHERS) this.ciphers.shift(); for (const r of this.recent) if (!r.keyOnly && at - (r.seen || r.at) < RECENT_MS) for (const f of this.cipherMatch(c, r)) found.push(f); }
    return found;
  }

  /** An encrypt call whose input was the page's content (pageContentKind): its output is looked for in what the page
   *  sends, as for typed text, and found output is reported as encrypted-content (encrypted-page-content-sent), citing the call. */
  encryptedContent(call) {
    if (!call || !call.tabId || !call.content) return [];
    const at = Date.now(); const alg = String(call.algorithm || '').slice(0, 40) || 'algorithm not reported'; const api = typeof call.api === 'string' && call.api ? call.api.slice(0, 60) : null;
    const c = { tabId: call.tabId, matches: [], content: String(call.content).slice(0, 60), inputBytes: Number(call.inputBytes) || 0, algorithm: alg, api, forms: cipherForms(call.output).concat(call.outputAlt ? cipherForms(call.outputAlt) : []), raw: cipherRaw(call.output), refEventId: call.refEventId, outputBytes: call.outputBytes || (call.output ? call.output.length : 0), at };
    if (!c.forms.length && !c.raw) return [];
    this.ciphers.push(c); if (this.ciphers.length > MAX_CIPHERS) this.ciphers.shift();
    const found = []; for (const r of this.recent) if (!r.keyOnly && at - (r.seen || r.at) < RECENT_MS) for (const f of this.cipherMatch(c, r)) found.push(f);
    return found;
  }

  contentFinding(c, r, how) {
    const rk = `${c.refEventId}|${r.refEventId}|content`; if (this.reported.has(rk)) return []; this.reported.set(rk, true);
    const host = hostOf(r.url || ''); const call = c.api ? `a call to ${c.api}` : `a Web Crypto encrypt call (${c.algorithm})`;
    const f = { kind: 'encrypted-content', tab_id: c.tabId, content_kind: c.content, content_bytes: c.inputBytes || undefined, algorithm: c.algorithm, api: c.api || undefined, encrypt_event_id: c.refEventId || undefined, ref_event_id: r.refEventId || undefined, url: r.url || undefined, host: host || undefined, where: r.where || undefined, encoding: how,
      note: `The page gave ${call} ${c.content} (${c.inputBytes} bytes), and the output of that call appeared ${r.where || 'in what the page sent'}${host ? ` of a request to ${host}` : ''}, written as ${how}. The recorder read the call's input and output in memory and kept neither.` };
    if (r.tabId !== c.tabId) { f.request_tab_id = r.tabId; f.note += ` The request came from another tab (${r.tabId}), not the one the call was made in (${c.tabId}).`; }
    return [f];
  }

  /** Whether a payload holds the output of an encrypt call that held typed text: typed-secret-sent, citing the call. */
  cipherMatch(c, r) {
    const how = this.cipherHow(c, r); if (!how) return [];
    return c.content ? this.contentFinding(c, r, how) : this.typedCipherFindings(c, r, how);
  }

  /** How the output of encrypt call c appears in payload r (base64, hex, raw bytes ...), or null. */
  cipherHow(c, r) {
    let how = null;
    const look = (text, lower) => { for (const [enc, form] of c.forms) if ((enc === 'hex' ? lower() : text).includes(form)) return enc; return null; };
    how = look(r.text, () => r.lower || (r.lower = r.text.toLowerCase()));
    // base64 in an address or a form body is URL-encoded (+ and / become %2B and %2F), and some JSON writers escape / as \/
    if (!how && /%2[bf]/i.test(r.text)) { let d = null; try { d = decodeURIComponent(r.text); } catch (_) { try { d = r.text.replace(/%2b/gi, '+').replace(/%2f/gi, '/').replace(/%3d/gi, '='); } catch (__) { d = null; } } if (d) { const h = look(d, () => d.toLowerCase()); if (h) how = h + ', URL-encoded'; } }
    if (!how && r.text.includes('\\/')) { const d = r.text.replace(/\\\//g, '/'); const h = look(d, () => d.toLowerCase()); if (h) how = h + ', with JSON-escaped slashes'; }
    if (!how) { if (!r.views) r.views = decodedViews(r.text); for (const v of r.views) { if (v.fold) continue; const h = look(v.text, () => v.text.toLowerCase()); if (h) { how = h + ', ' + v.encoding; break; } } }
    // base64 broken into lines (some CryptoJS builds wrap their output every 64 characters): the line breaks as sent, JSON-escaped
    // (\n) or URL-encoded (%0A) are taken out, after URL-decoding when the text is URL-encoded, and the forms looked for again
    if (!how && /[\r\n]|\\[rn]|%0[ad]/i.test(r.text)) { const cut = (x) => x.replace(/\\r|\\n|%0d|%0a|\r|\n/gi, ''); const cands = [cut(r.text)]; if (/%[0-9a-f]{2}/i.test(r.text)) { try { cands.push(cut(decodeURIComponent(r.text))); } catch (_) { /* not URL-encoded as a whole */ } }
      for (const d of cands) { const h = look(d, () => d.toLowerCase()); if (h) { how = h + ', with the line breaks inside it taken out'; break; } } }
    // sent as the bytes that came out of the call: a binary body or frame, on its own or after other bytes (an IV, a type byte)
    if (!how && c.raw && r.bytes) { const off = r.bytes.indexOf(c.raw); if (off >= 0) how = off === 0 ? 'raw bytes, as the call returned them, at the start' : `raw bytes, as the call returned them, after ${off} other byte${off === 1 ? '' : 's'}`; }
    if (!how && r.far) { for (const [enc, form] of c.forms) { const at = r.far.indexOf(form); if (at >= 0) { how = enc + farWhere(at, form.length); break; } } }
    return how;
  }

  typedCipherFindings(c, r, how) {
    const out = [];
    for (const { entry, m } of c.matches) {
      const rk = `${entry.tabId}|${entry.label}|${r.refEventId}|${c.refEventId}|cipher`; if (this.reported.has(rk)) continue; this.reported.set(rk, true);
      const f = this.finding(entry, r, { matched: m.matched, encoding: `encrypted in the page with ${c.api ? `${c.api} (a page script library)` : `Web Crypto (${c.algorithm})`}, the encrypted bytes written as ${how}` }, 1);
      const host = f.host; const whole = f.whole_value; const ordinary = entry.sensitive === false;
      if (ordinary) { f.kind = 'ordinary-encrypted'; f.sensitive = false; const ph = hostOf(entry.pageUrl); f.page_host = ph || undefined; f.same_site = host && ph ? siteOfHost(host) === siteOfHost(ph) : undefined; f.before_submit = undefined; }
      f.encrypt_event_id = c.refEventId || undefined; f.typed_text_into_encryption = m.encoding;
      f.note = `${whole ? 'The text' : `The first ${m.matched} of ${entry.value.length} characters of the text`} typed into "${entry.label}" ${heldAs(entry)} went into ${c.api ? `a call to ${c.api}` : `a Web Crypto encrypt call (${c.algorithm})`}${m.encoding !== 'as written' ? ` (${m.encoding})` : ''}, and the output of that call appeared ${r.where}${host ? ` of a request to ${host}` : ''}, written as ${how}. The recorder matched the call's input and output in memory; this event holds neither, nor the value, only its length. The encrypt call and the request it cites are journaled; the request as it was sent.`;
      if (r.tabId !== c.tabId) { f.request_tab_id = r.tabId; f.note += ` The request came from another tab (${r.tabId}), not the one the call was made in (${c.tabId}).`; }
      out.push(f);
    }
    return out;
  }

  /** At finish: per-key runs that grew after their last report (reports are made at 4, 8, 16… characters while typing). */
  flush() { const out = []; for (const entry of this.fields.values()) if (entry.sensitive) { const pk = this.perKey(entry, true); if (pk) out.push(pk); } return out; }
  outgoing(item) {
    if (!item || !item.tabId || !item.text) return [];
    // The views read the first 256 KiB; past it, up to 8 MiB more (with 1 KiB of overlap), only the plain whole-value forms are
    // looked for (farMatch, and cipher output), so filler put before the value does not hide it. Tails are kept for payloads of the last
    // 15 s (RECENT_MS), newest first, up to two whole tails in all (FAR_BUDGET); an older tail past that is dropped.
    const all = String(item.text); const long = all.length > 262144; const copy = (x) => Buffer.from(x, 'utf16le').toString('utf16le'); /* a copy, every UTF-16 unit kept: a slice would keep the whole payload in memory */ const r = { ...item, text: long ? copy(all.slice(0, 262144)) : all, far: long ? copy(all.slice(262144 - FAR_OVERLAP, 262144 + FAR_TAIL)) : undefined, bytes: Buffer.isBuffer(item.bytes) && item.bytes.length ? Buffer.from(item.bytes.subarray(0, MAX_RECENT_BYTES)) : undefined /* a copy: a view would keep the whole decoded body in memory */, at: 0, seen: Date.now() }; r.at = givenTime(item.sentAt, r.seen) || item.at || r.seen; /* at: when it was sent, as far as known; seen: when it got here */
    this.recent.push(r); if (this.recent.length > MAX_RECENT) this.recent.shift(); let farKept = 0; for (let k = this.recent.length - 1; k >= 0; k--) { const x = this.recent[k]; if (!x.far) continue; if (r.seen - (x.seen || x.at) > RECENT_MS || farKept + x.far.length > FAR_BUDGET) { delete x.far; delete x.farMiss; continue; } farKept += x.far.length; }
    if ((r.keyOnly || r.text.length <= KEY_PAYLOAD_CHARS) && (r.atoms || (r.atoms = r.keyOnly ? [r.text] : atomsOf(r.text))).some(oneKeyAtom)) { /* it holds a value that can stand for one key */ const kp = this.recentKeys; kp.push(r); if (kp.length > MAX_KEY_PAYLOADS || r.seen - kp[0].seen > KEY_PAYLOAD_MS) { let cut = 0; while (cut < kp.length - 1 && (kp.length - cut > MAX_KEY_PAYLOADS || r.seen - kp[cut].seen > KEY_PAYLOAD_MS)) cut++; if (cut) kp.splice(0, cut); } }
    // whether this payload could be one key of a field or one box of a code: the timing rules are run only then (they read every kept payload)
    const oneKey = (chars) => { if (!r.keyOnly && r.text.length > KEY_PAYLOAD_CHARS) return false; const atoms = r.atoms || (r.atoms = r.keyOnly ? [r.text] : atomsOf(r.text)); return atoms.some((a) => chars.some((c) => keyMatches(c, a))); };
    const found = [];
    if (this.groups.size && !r.keyOnly) for (const g of this.groups.values()) { if (r.at < g.since - 50) continue; const f = this.groupMatch(g, r); if (f) found.push(f); const hf = this.groupHash(g, r); if (hf) found.push(hf); }
    if (this.groups.size) for (const g of this.groups.values()) if (g.tabId === r.tabId && g.code && oneKey(g.chars)) for (const f of this.perBox(g)) found.push(f);
    if (!r.keyOnly) { let seen = this.runsSeen.get(r.tabId); if (!seen) { seen = new Map(); this.runsSeen.set(r.tabId, seen); if (this.runsSeen.size > 60) this.runsSeen.delete(this.runsSeen.keys().next().value); } if (seen.size < 50000) for (const run of digitRuns(r.text)) if (!seen.has(run)) seen.set(run, r.at); }
    // the last part of an address path stands for one key only: it is checked for one key per request and nothing else
    if (r.keyOnly) { for (const entry of this.fields.values()) if (entry.tabId === r.tabId && entry.sensitive && entry.keys.length && oneKey(entry.keys.map((k) => k.c))) { const pk = this.perKey(entry); if (pk) found.push(pk); } return found; }
    for (const entry of this.fields.values()) {
      // text typed into a sensitive field on one tab, sent by another (a window the page opened, another tab of the page): the whole
      // value or a long run of it, in the forms payloads are read in; per-key and piece runs stay within the tab, as they rely on timing
      if (entry.tabId !== r.tabId) { if (entry.sensitive && entry.value.length >= 4) { const f = this.match(entry, r); if (f) { f.request_tab_id = r.tabId; f.note += ` The request came from another tab (${r.tabId}), not the one the text was typed in (${entry.tabId}).`; found.push(f); } } continue; }
      if (entry.sensitive && entry.value.length >= 4) { const f = this.match(entry, r); if (f) found.push(f); }
      const hf = this.hashMatch(entry, r); if (hf) found.push(hf);
      if (entry.sensitive) { if (entry.keys.length && oneKey(entry.keys.map((k) => k.c))) { const pk = this.perKey(entry); if (pk) found.push(pk); } const pc = this.pieces(entry); if (pc) found.push(pc); }
    }
    // the output of an encrypt call that held typed text
    if (this.ciphers.length) { this.ciphers = this.ciphers.filter((c) => r.at - c.at < CIPHER_MS); for (const c of this.ciphers) for (const f of this.cipherMatch(c, r)) found.push(f); } // any tab: a window the page opened can send it
    return found;
  }

  /** Consecutive runs of the typed text, each a value on its own in a later request to one address (a key logger that buffers). */
  pieces(entry) {
    if (entry.value.length < MIN_PREFIX) return null;
    const keyTimes = entry.keys && entry.keys.length === entry.value.length ? entry.keys.map((k) => k.at) : null;
    const byHost = new Map();
    // one endpoint (host and path): a key logger that buffers posts to one address, and two senders on one host must not join into one run
    for (const r of this.recent) if (r.tabId === entry.tabId && !r.keyOnly && r.at >= (entry.since || 0) - 50) { const h = r.endpoint !== undefined ? r.endpoint : (r.endpoint = endpointOf(r.url)); if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push({ at: r.at, atoms: r.atoms || (r.atoms = atomsOf(r.text)), r }); }
    let best = null;
    // A run one request to the address carried whole was not sent in pieces. A page that sends
    // the whole value typed so far after every key, with a fixed setting holding a lone digit (minProximity: 7), matched 'fwrpwd' + '7'.
    const carriedWhole = (list, run) => list.some((x) => { const t = String(x.r.text || '').slice(0, 262144).toLowerCase(); if (t.includes(run)) return true; if (!/[%+]/.test(t)) return false; try { return decodeURIComponent(t.replace(/\+/g, ' ')).includes(run); } catch (_) { return false; } });
    for (const [endpoint, list] of byHost) { const m = piecesOf(entry.value, list, keyTimes); if (m && !carriedWhole(list, entry.value.slice(0, m.matched).toLowerCase()) && (!best || m.matched > best.matched)) best = { ...m, endpoint }; }
    if (!best) return null;
    const rk = `${entry.tabId}|${entry.label}|${best.endpoint}|pieces`; const prior = this.reported.get(rk);
    // reported when first seen, then when the run has grown by MIN_PREFIX characters or reached the whole value
    if (prior && !(best.matched >= prior.matched + MIN_PREFIX || (best.matched === entry.value.length && prior.matched < best.matched))) return null;
    if (prior && prior.count >= MAX_REPORTS_PER_FIELD_HOST) return null;
    const count = (prior ? prior.count : 0) + 1; this.reported.set(rk, { count, matched: best.matched });
    return this.finding(entry, best.last.r, { matched: best.matched, encoding: `in ${best.pieces} pieces${best.caseDiffers ? ', letter case differs' : ''}`, pieces: best.pieces }, count);
  }

  /** The longest run of consecutive typed characters that each went out alone, in its own payload to one host, within 1.5 s of being typed.
   *  A character typed again that produced no payload of its own does not end the run when that same character already went out earlier
   *  in it (a sender that asks for each address once, such as stylesheet rules that load one image per character: the browser does not
   *  request an address it has already loaded); such characters are counted as not sent, and the run is then never the whole value. */
  perKey(entry, final = false) {
    if (!entry.keys || entry.keys.length < PER_KEY_MIN) return null;
    const byHost = new Map();
    // path items run apart, per host and directory (url(/k/a.gif), /k/b.gif ...): a short endpoint name such as /api/k never joins a run of other payloads
    for (const r of this.recentKeys) if (r.tabId === entry.tabId && r.at >= entry.keys[0].at - PER_KEY_WINDOW_MS) { const h = r.keyOnly ? hostOf(r.url) + '|path:' + pathDir(r.url) : hostOf(r.url); if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(r); }
    let best = null;
    for (const [host, list] of byHost) {
      let run = 0; let top = 0; let topLast = null; const used = new Set(); const usedRef = new Set(); let after = -Infinity; let sent = new Set(); let repeats = 0; let topRepeats = 0; let last = null;
      for (const k of entry.keys) {
        const hit = list.find((r) => !used.has(r) && !(r.refEventId && usedRef.has(r.refEventId)) && r.at >= after && Math.abs(r.at - k.at) <= PER_KEY_WINDOW_MS && (r.atoms || (r.atoms = r.keyOnly ? [r.text] : atomsOf(r.text))).some((a) => keyMatches(k.c, a)));
        if (hit) { used.add(hit); if (hit.refEventId) usedRef.add(hit.refEventId); after = hit.at; run += 1; sent.add(k.c); last = hit; }
        else if (run > 0 && sent.has(k.c)) { run += 1; repeats += 1; }
        else { run = 0; repeats = 0; sent = new Set(); last = null; }
        if (run > top && run - repeats >= 1) { top = run; topRepeats = repeats; topLast = last; }
      }
      if (top - topRepeats >= PER_KEY_MIN && (!best || top > best.top)) best = { host, top, repeats: topRepeats, r: topLast };
    }
    if (!best) return null;
    const rk = `${entry.tabId}|${entry.label}|${best.host}|per-key`; const prior = this.reported.get(rk);
    // reported when the run reaches the threshold, then each time it doubles (4, 8, 16…): growth stays visible without one event per
    // key; flush() (at finish) reports a run that grew after its last report
    if (prior && (final ? best.top <= prior.top : best.top < prior.top * 2)) return null;
    const count = (prior ? prior.count : 0) + 1;
    this.reported.set(rk, { count, top: best.top });
    const f = this.finding(entry, best.r, { matched: best.top, encoding: best.repeats ? 'one character per request, characters typed again not sent again' : 'one character per request', repeats: best.repeats }, count);
    if (final) { f.reported_at_finish = true; f.note += ' Reported when the case was finished: the run had grown after its last report.'; }
    return f;
  }

  /** A hash of the field's current value in the payload. One report per field, host, algorithm and payload. */
  hashMatch(entry, r) {
    if (!entry.hashes || !entry.hashes.length) return null;
    const lower = r.lower || (r.lower = r.text.toLowerCase());
    const h = entry.hashes.find((x) => lower.includes(x.hex)); if (!h) return null;
    const host = safeAddress(r.url, entry.value, [h.hex]).host; const rk = `${entry.tabId}|${entry.label}|${host}|hash|${h.algorithm}`;
    const prior = this.reported.get(rk) || { count: 0, refs: new Set() };
    if (prior.refs.has(r.refEventId) || prior.count >= MAX_REPORTS_PER_FIELD_HOST) return null;
    prior.count += 1; prior.refs.add(r.refEventId); this.reported.set(rk, prior);
    const submitAt = this.submits.get(entry.tabId) || 0;
    return {
      kind: 'hash',
      tab_id: entry.tabId, field_label: entry.label, key_run: entry.keyRun || undefined, sensitive: entry.sensitive, value_length: entry.value.length,
      algorithm: h.algorithm, normalised: h.normalised, where: r.where,
      url: safeAddress(r.url, entry.value, [h.hex]).url, host: safeAddress(r.url, entry.value, [h.hex]).host, ref_event_id: r.refEventId || undefined,
      before_submit: !(submitAt && submitAt >= entry.at - 60000 && submitAt <= r.at), occurrence: prior.count,
      note: `The ${h.algorithm} hash of the text typed into "${entry.label}"${h.normalised === 'as typed' ? '' : ' (trimmed and lower-cased)'} appeared ${r.where}${host ? ` of a request to ${host}` : ''}. Neither the hash nor the value is kept in this event.`
    };
  }

  match(entry, r) {
    const m = matchPayload(entry.value, r); if (!m) return null;
    const host = hostOf(r.url);
    const rk = `${entry.tabId}|${entry.label}|${host}|${r.where}`;
    const prior = this.reported.get(rk) || { count: 0, lengths: new Set(), refs: new Set() };
    /* A message read in memory (r.probe) cites the last journaled message of its channel, which can stay the same for many messages (a MessageChannel port's traffic is not journaled at all): such matches are told once per length and form, not once per cited event */ const lk = r.probe ? `${m.matched}|${m.encoding}|probe` : `${m.matched}|${m.encoding}|${r.refEventId}`;
    if ((!r.probe && prior.refs.has(r.refEventId)) || prior.lengths.has(lk)) return null;
    if (prior.count >= MAX_REPORTS_PER_FIELD_HOST) return null;
    prior.count += 1; if (!r.probe) prior.refs.add(r.refEventId); prior.lengths.add(lk); this.reported.set(rk, prior);
    return this.finding(entry, r, m, prior.count);
  }

  finding(entry, r, m, occurrence) {
    const host = safeAddress(r.url, entry.value).host;
    const submitAt = this.submits.get(entry.tabId) || 0;
    const whole = m.matched === entry.value.length && !m.repeats;
    const perKey = /^one character per request/.test(m.encoding); const by = initiatorOf(r); const inPieces = Boolean(m.pieces);
    return {
      tab_id: entry.tabId,
      field_label: entry.label,
      key_run: entry.keyRun || undefined,
      value_length: entry.value.length,
      matched_chars: m.matched,
      whole_value: whole,
      encoding: m.encoding,
      where: r.where,
      // the address without its query or fragment: those can carry the very text this event must not hold (the request event keeps the full address)
      url: r.keyOnly ? withoutPathKey(r.url) : safeAddress(r.url, entry.value).url,
      host: safeAddress(r.url, entry.value).host,
      ref_event_id: r.refEventId || undefined,
      before_submit: !(submitAt && submitAt >= entry.at - 60000 && submitAt <= r.at),
      occurrence,
      pieces: inPieces ? m.pieces : undefined,
      repeats_not_sent: m.repeats || undefined,
      initiator: by || undefined,
      note: inPieces
        ? `${m.matched} consecutive characters typed into "${entry.label}" ${heldAs(entry)} went to ${host || 'an address'} in ${m.pieces} pieces, each a value on its own in a separate request${m.encoding.includes('case') ? ' (letters compared without case)' : ''}. The characters are not recorded; the value's length is.`
        : perKey
        ? (m.repeats ? `Of ${m.matched} consecutive characters typed into "${entry.label}" ${heldAs(entry)}, ${m.matched - m.repeats} each went to ${host || 'an address'} on its own, ${r.where}, within 1.5 s of being typed; the other ${m.repeats} were characters typed again that had already gone out earlier in that run, and no new request carried them.` : `${m.matched} consecutive characters typed into "${entry.label}" ${heldAs(entry)} each went to ${host || 'an address'} on its own, ${r.where}, within 1.5 s of being typed.`) + (by ? ` Chromium reports the requests as made by ${by.type === 'parser' ? 'the document or stylesheet at' : by.type === 'script' ? 'a script at' : `"${by.type}" from`} ${by.url || 'an address not reported'}.` : '') + ` The characters are not recorded; the value's length is.`
        : `${whole ? 'The text' : `The first ${m.matched} of ${entry.value.length} characters of the text`} typed into "${entry.label}" ${heldAs(entry)} appeared ${r.where}${host ? ` of a request to ${host}` : ''}${m.encoding !== 'as written' ? `, ${m.encoding}` : ''}. This event does not hold the value, only its length; the request it cites is journaled as it was sent.`
    };
  }

  /** A whole path segment or host-name label of an http(s)/ws(s) address that is a typed sensitive value, as written or encoded.
   *  Only values of ADDRESS_MIN characters or more and only exact segments count, so ordinary paths (/2024/) are not matched;
   *  the finding withholds the segment or label that holds the value. */
  addressMatch(item, onlyEntry) {
    if (!item || !item.tabId || !/^(https?|wss?):\/\//i.test(String(item.url || ''))) return [];
    if (!onlyEntry) { const now = Date.now(); this.recentAddr = (this.recentAddr || []).filter((r) => now - r.at < RECENT_MS); this.recentAddr.push({ tabId: item.tabId, url: item.url, refEventId: item.refEventId, at: now }); if (this.recentAddr.length > MAX_RECENT) this.recentAddr.shift(); }
    let u; try { u = new URL(item.url); } catch (_) { return []; }
    const hint = item.hint ? String(item.hint).slice(0, 40) : ''; /* a DNS hint sends only the host name: its path is never requested */
    const ice = item.ice ? String(item.ice).toLowerCase().slice(0, 8) : ''; /* a WebRTC ICE server (stun:, turn:) given to RTCPeerConnection: a host name and port, no path */
    // each segment as it is (decoded) and with a file extension removed: /b/<base64 of the value>.gif carries the value as the whole name
    const segs = hint || ice ? [] : u.pathname.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch (_) { return x; } }).flatMap((x) => { const bare = x.replace(/\.[A-Za-z0-9]{1,5}$/, ''); return bare && bare !== x ? [x, bare] : [x]; });
    const labels = u.hostname.toLowerCase().split('.'); const found = [];
    // The host name read as hex or base32, its labels joined: a script that packs what it captured (more than one value) into labels
    let across = null; const acrossViews = () => across || (across = decodedViews(u.hostname).filter((x) => !x.fold && /^inside (?:base32|hex)/.test(x.encoding)));
    for (const entry of onlyEntry ? [onlyEntry] : this.fields.values()) {
      if (entry.tabId !== item.tabId || !entry.sensitive || typeof entry.value !== 'string' || entry.value.length < ADDRESS_MIN) continue;
      const forms = addressForms(entry.value); let hit = null;
      for (const x0 of segs) { const x = x0.replace(/=+$/, '') || x0; let enc = forms.path.get(x); if (!enc && /^[0-9a-f]+$/i.test(x)) { enc = forms.path.get(x.toLowerCase()); if (enc && enc !== 'hex') enc += ' (letters compared without case)'; } if (enc) { hit = { part: 'path', enc }; break; } }
      if (!hit) for (let i = 0; i < labels.length; i++) { const enc = forms.host.get(labels[i]); if (enc) { hit = { part: 'host', enc, index: i }; break; } }
      if (!hit) { const d = acrossViews().find((x) => x.text.indexOf(entry.value) >= 0); if (d) hit = { part: 'host', enc: d.encoding, index: 0, across: true }; }
      if (!hit) continue;
      if (entry.pageUrl && siteOfHost(hostOf(entry.pageUrl)) && siteOfHost(hostOf(entry.pageUrl)) === siteOfHost(u.hostname)) continue;
      let host = u.hostname;
      if (hit.part === 'host') { const site = siteOfHost(u.hostname); const siteLabels = site ? site.split('.').length : 0; host = site && hit.index < labels.length - siteLabels ? site : '[withheld: a label of the host name holds the value]'; }
      const rk = entry.tabId + '|' + entry.label + '|' + host + '|' + hit.part; const prior = this.reported.get(rk) || { count: 0, refs: new Set(), lengths: new Set() };
      if (prior.refs.has(item.refEventId) || prior.count >= MAX_REPORTS_PER_FIELD_HOST) continue; prior.count += 1; prior.refs.add(item.refEventId); this.reported.set(rk, prior);
      const submitAt = this.submits.get(entry.tabId) || 0; const lab = hit.across ? 'in the host-name labels' : 'in a host-name label'; const where = ice ? `${lab} of a WebRTC ${ice.toUpperCase()} server address` : hint ? `${lab} of a ${hint} hint` : hit.part === 'path' ? 'in a path segment of the address' : lab + ' of the address';
      found.push({ tab_id: entry.tabId, field_label: entry.label, value_length: entry.value.length, matched_chars: entry.value.length, whole_value: true, encoding: hit.enc, where,
        url: ice ? ice + ':[host withheld]' : hit.part === 'path' ? u.protocol + '//' + u.host + '/[path withheld: a segment holds the value]' : u.protocol + '//[host withheld]', host, ref_event_id: item.refEventId || undefined,
        before_submit: !(submitAt && submitAt >= entry.at - 60000 && submitAt <= Date.now()), occurrence: prior.count,
        hint: hint || undefined, ice_scheme: ice || undefined,
        note: ice ? 'The text typed into "' + entry.label + '" (a field whose value the recorder does not keep) was a whole label of the host name of a WebRTC ' + ice.toUpperCase() + ' server' + (host.charAt(0) === '[' ? '' : ' under ' + host) + ' that a script gave to RTCPeerConnection' + (hit.enc !== 'as written' ? ', ' + hit.enc : '') + '. Gathering connection candidates makes the browser contact that server by name; no HTTP request is made for it, so none appears in the network log. Whether a lookup of the name took place is shown only by a DNS lookup of it in the NetLog, if one is recorded. The cited event is the peer connection, with the server address as the script gave it; this event does not hold the value.' : hint ? 'The text typed into "' + entry.label + '" (a field whose value the recorder does not keep) was a whole label of a host name' + (host.charAt(0) === '[' ? '' : ' under ' + host) + ' that the page gave in a <link rel="' + hint + '"> hint' + (hit.enc !== 'as written' ? ', ' + hit.enc : '') + '. Such a hint asks the browser to look the name up ahead of any request, which sends the name to the DNS resolver and the servers that answer for that domain; no request to it need appear in the network log. This event withholds the host name and does not hold the value, only its length; the hint it cites is journaled as the page wrote it.' : 'The text typed into "' + entry.label + '" (a field whose value the recorder does not keep) was a whole ' + (hit.part === 'path' ? 'segment of the path of a request to ' + host : 'label of the host name of a request' + (host.charAt(0) === '[' ? '' : ' under ' + host)) + (hit.enc !== 'as written' ? ', ' + hit.enc : '') + '. This event withholds that part of the address and does not hold the value, only its length; the request it cites is journaled as it was sent, with the full address.' });
      if (hit.across) found[found.length - 1].note = found[found.length - 1].note.replace('was a whole label of', 'was in the labels of');
    }
    return found;
  }

  /** Whether a hash given by a page-side record is that of a value typed into a sensitive field (held in memory): such a hash is not
   *  journaled. kind: 'fnv' (the page hook's hash of a storage or cookie value) or 'sha16' (the first 16 hex of SHA-256). */
  holdsHashOf(kind, hash) { if (!hash) return false; for (const entry of [...this.fields.values(), ...this.groups.values()]) { if (!entry.sensitive || !entry.value) continue; /* every prefix too: a page that stores the field at each key, or a record that folds several writes into one, gives the hash of an earlier state */ for (let n = entry.value.length; n >= 1; n--) { const v = entry.value.slice(0, n); const h = kind === 'fnv' ? fnvPair(v) : require('node:crypto').createHash('sha256').update(v).digest('hex').slice(0, 16); if (h === hash) return true; } } return false; }
  /** Values typed into sensitive fields on a tab, as held now (in memory): for taking them out of a DOM snapshot's copy. */
  sensitiveValues(tabId) { const out = []; for (const entry of this.fields.values()) if (entry.tabId === tabId && entry.sensitive && entry.value) out.push(entry.value); for (const g of this.groups.values()) if (g.tabId === tabId && g.code) out.push(g.code); return out; }
  clear() { this.groups.clear(); this.runsSeen.clear(); this.fields.clear(); this.recent = []; this.recentStored = []; this.submits.clear(); this.reported.clear(); this.ciphers = []; this.recentKeys = []; }
}

module.exports = { pageContentKind, cipherForms, pathKey, withoutPathKey, piecesOf, hashesOf, SecretWatch, longestMatch, matchPayload, decodedViews, atomsOf, MIN_PREFIX, PER_KEY_MIN };
