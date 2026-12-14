'use strict';
// Sensitive field values are matched against outgoing traffic in memory only; findings never carry the value.
const assert = require('node:assert');
const { SecretWatch, longestMatch } = require('../app/secret-watch');

const SECRET = 'Tr0ub4dor&3xyz';
// longestMatch: whole value, prefixes, encodings, and nothing for short or absent text
assert.deepEqual(longestMatch(SECRET, `p=${SECRET}&u=a`), { matched: SECRET.length, encoding: 'as written' });
assert.deepEqual(longestMatch(SECRET, `p=${encodeURIComponent(SECRET)}`), { matched: SECRET.length, encoding: 'URL-encoded' });
assert.equal(longestMatch(SECRET, `k=${SECRET.slice(0, 7)}`).matched, 7, 'a typed-so-far prefix of 7 characters');
assert.equal(longestMatch(SECRET, `k=${SECRET.slice(0, 5)}`), null, 'fewer than 6 characters of a longer value do not count');
assert.equal(longestMatch(SECRET, `d=${Buffer.from(SECRET).toString('base64')}`).encoding, 'base64');
assert.equal(longestMatch('abc', 'abc'), null, 'values under 4 characters are never matched');
assert.equal(longestMatch(SECRET, 'nothing here'), null);

// SecretWatch: request after the value, value after the request (probe race), submit ordering, no value in findings
const w = new SecretWatch();
assert.deepEqual(w.outgoing({ tabId: 'T1', where: 'in the body', text: 'x=1', url: 'https://a.example/c', refEventId: 'E1' }), []);
const early = w.outgoing({ tabId: 'T1', where: 'in the body', text: `pw=${SECRET.slice(0, 8)}`, url: 'https://collect.example/k', refEventId: 'E2' });
assert.deepEqual(early, [], 'no probe yet');
const late = w.note('T1', { label: 'Password', value: SECRET.slice(0, 8), value_hash: 'h8' });
assert.equal(late.length, 1, 'a probe arriving after the request still matches it');
assert.equal(late[0].host, 'collect.example'); assert.equal(late[0].matched_chars, 8); assert.equal(late[0].before_submit, true);
w.note('T1', { label: 'Password', value: SECRET, value_hash: 'hfull' });
const sent = w.outgoing({ tabId: 'T1', where: 'in the body', text: `pw=${SECRET}`, url: 'https://collect.example/k', refEventId: 'E3' });
assert.equal(sent.length, 1); assert.equal(sent[0].whole_value, true); assert.equal(sent[0].value_hash, undefined, 'a finding holds no hash of the value (a hash of a short or guessable value is reversed by trying values)');
for (const f of [...late, ...sent]) assert.ok(!JSON.stringify(f).includes(SECRET.slice(0, 6)), 'a finding never carries the value or a prefix of it');
w.submitted('T1');
const afterSubmit = w.outgoing({ tabId: 'T1', where: 'in the body', text: `password=${SECRET}`, url: 'https://login.example/post', refEventId: 'E4' });
assert.equal(afterSubmit[0].before_submit, false, 'sent after a submit on that tab');
// Text typed on one tab and sent by another (a window the page opened) is found, and the finding names both tabs
{ const other = w.outgoing({ tabId: 'T2', where: 'in the body', text: `pw=${SECRET}`, url: 'https://x.example/', refEventId: 'E5' }); assert.equal(other.length, 1, 'a request from another tab carrying this tab’s field is found'); assert.equal(other[0].tab_id, 'T1'); assert.equal(other[0].request_tab_id, 'T2'); assert.ok(/another tab [(]T2[)], not the one the text was typed in [(]T1[)]/.test(other[0].note), other[0].note); assert.ok(!JSON.stringify(other[0]).includes(SECRET.slice(0, 6))); }
assert.deepEqual(w.outgoing({ tabId: 'T1', where: 'in the body', text: `pw=${SECRET}`, url: 'https://login.example/post', refEventId: 'E4' }), [], 'one report per event');
w.clear(); assert.equal(w.fields.size, 0);

// the value inside a payload that was encoded as a whole (btoa(JSON.stringify({…})), or hex)
const w2 = new SecretWatch(); w2.note('T1', { label: 'Password', value: SECRET, value_hash: 'h' });
const wrapped = w2.outgoing({ tabId: 'T1', where: 'in the body', text: 'd=' + Buffer.from(JSON.stringify({ u: 'someone', p: SECRET })).toString('base64'), url: 'https://cdn-stats.example/c', refEventId: 'W1' });
assert.equal(wrapped.length, 1); assert.equal(wrapped[0].encoding, 'inside base64'); assert.equal(wrapped[0].whole_value, true);
const hexed = w2.outgoing({ tabId: 'T1', where: 'in the address', text: 'x=' + Buffer.from('pw:' + SECRET).toString('hex'), url: 'https://cdn-stats.example/h', refEventId: 'W2' });
assert.equal(hexed[0].encoding, 'inside hex');
const urlsafe = w2.outgoing({ tabId: 'T1', where: 'in a socket frame', text: Buffer.from('{"pw":"' + SECRET + '"}').toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), url: 'wss://cdn-stats.example/s', refEventId: 'W3' });
assert.equal(urlsafe[0].encoding, 'inside base64', 'URL-safe base64 too');
assert.deepEqual(w2.outgoing({ tabId: 'T1', where: 'in the body', text: 'd=' + Buffer.from('nothing to see in this one').toString('base64'), url: 'https://cdn-stats.example/c', refEventId: 'W4' }), []);

// one character per request: a key logger sending each typed character alone
const w3 = new SecretWatch(); const typedPw = 'K9#mQ2xY'; let pk = [];
for (let i = 1; i <= typedPw.length; i++) { pk = pk.concat(w3.note('T1', { label: 'Password', value: typedPw.slice(0, i), value_hash: 'h' + i })); const ch = typedPw[i - 1]; pk = pk.concat(w3.outgoing({ tabId: 'T1', where: i % 2 ? 'in the address' : 'in a socket frame', text: i % 2 ? 'k=' + encodeURIComponent(ch) : JSON.stringify({ key: ch.codePointAt(0) }), url: 'https://keys.example/k', refEventId: 'K' + i })); }
const perKey = pk.filter((f) => f.encoding === 'one character per request');
assert.equal(perKey.length, 2, 'reported at 4 characters and again at 8 (the whole value): ' + JSON.stringify(perKey.map((f) => f.matched_chars)));
assert.equal(perKey[0].matched_chars, 4); assert.equal(perKey[1].whole_value, true); assert.equal(perKey[1].host, 'keys.example');
for (const f of perKey) assert.ok(![...typedPw].some((ch) => f.note.includes('"' + ch + '"')) && !JSON.stringify(f).includes(typedPw.slice(0, 2)), 'per-key findings never carry the characters');
// unrelated traffic while typing does not look like per-key sending
const w4 = new SecretWatch(); let none = [];
for (let i = 1; i <= 8; i++) { none = none.concat(w4.note('T1', { label: 'Password', value: 'abcdefgh'.slice(0, i), value_hash: 'h' })); none = none.concat(w4.outgoing({ tabId: 'T1', where: 'in the address', text: 'v=1&t=pageview', url: 'https://stats.example/c', refEventId: 'N' + i })); }
assert.deepEqual(none.filter((f) => f.encoding === 'one character per request'), []);
// a hash of a typed value: ordinary fields are checked for hashes only (their plain text is matched from the journal)
const crypto = require('node:crypto'); const hw = new SecretWatch(); const mail = ' Analyst@Corp.example';
for (let i = 1; i <= mail.length; i++) hw.note('T1', { label: 'Email', value: mail.slice(0, i), sensitive: false });
assert.deepEqual(hw.outgoing({ tabId: 'T1', where: 'in the address', text: '?em=' + encodeURIComponent(mail), url: 'https://www.example.com/s', refEventId: 'P0' }), [], 'plain text of an ordinary field is not matched here');
const lowHash = crypto.createHash('sha256').update(mail.trim().toLowerCase()).digest('hex');
const hashed = hw.outgoing({ tabId: 'T1', where: 'in the address', text: '?ud[em]=' + lowHash.toUpperCase(), url: 'https://ads.example.net/conv?x=1', refEventId: 'H1' });
assert.equal(hashed.length, 1); assert.equal(hashed[0].kind, 'hash'); assert.equal(hashed[0].algorithm, 'SHA-256'); assert.equal(hashed[0].normalised, 'trimmed and lower-cased'); assert.equal(hashed[0].sensitive, false); assert.equal(hashed[0].url, 'https://ads.example.net/conv');
assert.ok(!JSON.stringify(hashed[0]).toLowerCase().includes(lowHash) && !JSON.stringify(hashed[0]).includes('Corp.example'), 'neither the hash nor the value is in the finding');
assert.equal(hw.outgoing({ tabId: 'T1', where: 'in the body', text: 'h=' + crypto.createHash('md5').update(mail).digest('hex'), url: 'https://ads.example.net/b', refEventId: 'H2' })[0].algorithm, 'MD5');
assert.deepEqual(hw.outgoing({ tabId: 'T1', where: 'in the body', text: 'h=' + crypto.createHash('sha256').update('someone-else@corp.example').digest('hex'), url: 'https://ads.example.net/b', refEventId: 'H3' }), []);
const sw = new SecretWatch(); sw.note('T1', { label: 'PIN', value: '12345' }); const pinHash = sw.outgoing({ tabId: 'T1', where: 'in the body', text: 'p=' + crypto.createHash('sha1').update('12345').digest('hex'), url: 'https://x.example/p', refEventId: 'H4' });
assert.equal(pinHash.length, 1); assert.equal(pinHash[0].sensitive, true); assert.equal(pinHash[0].algorithm, 'SHA-1');
// A buffering key logger (pieces), character codes, and the body decoder
{
  const { decodeBody } = require('../app/body-decoder'); const zlib = require('node:zlib');
  const sw = new SecretWatch(); let now = 1000; const realNow = Date.now; Date.now = () => now;
  try {
    let v = ''; const got = [];
    for (const ch of 'xQ7rTz4Kp9') { v += ch; now += 100; got.push(...sw.note('T', { label: 'Password', value: v })); if (v.length % 3 === 0) { now += 20; got.push(...sw.outgoing({ tabId: 'T', where: 'in the body', text: JSON.stringify({ b: v.slice(-3) }), url: 'https://kl.test/kb', refEventId: 'B' + v.length })); } }
    const pc = got.filter((x) => /pieces/.test(x.encoding)); assert.deepEqual(pc.map((x) => [x.matched_chars, x.pieces, x.encoding]), [[6, 2, 'in 2 pieces'], [9, 3, 'in 3 pieces']]);
    assert.ok(pc.every((x) => !JSON.stringify(x).includes('xQ7') && /in \d pieces, each a value on its own/.test(x.note)), 'no characters in the finding');
    { const s2 = new SecretWatch(); let v2 = ''; const g2 = []; for (const ch of 'aB3dE6gH') { v2 += ch; now += 100; g2.push(...s2.note('U', { label: 'Password', value: v2 })); now += 10; g2.push(...s2.outgoing({ tabId: 'U', where: 'in the address', text: '?v=' + v2.slice(0, 4), url: 'https://one.test/k?v=x', refEventId: 'K' + v2.length })); g2.push(...s2.outgoing({ tabId: 'U', where: 'in the address', text: '?c=' + ch, url: 'https://one.test/kk?c=x', refEventId: 'KK' + v2.length })); }
      assert.equal(g2.filter((x) => /pieces/.test(x.encoding)).length, 0, `two senders on one host are not one run: ${JSON.stringify(g2.map((x) => x.encoding))}`); }
    now += 50; const cc = sw.outgoing({ tabId: 'T', where: 'in the body', text: '[120,81,55,114,84,122,52,75,112,57]', url: 'https://kc.test/c', refEventId: 'C' });
    assert.equal(cc.length, 1); assert.equal(cc[0].encoding, 'as character codes'); assert.equal(cc[0].whole_value, true);
  } finally { Date.now = realNow; }
  { const { longestMatch: lm } = require('../app/secret-watch'); assert.equal(lm('123456', 'x=48,49,50,51,52,53,54,55'), null, 'a run inside an ascending list of numbers is not the typed text'); assert.equal(lm('abcd', '197,98,99,1000'), null, 'numbers are whole'); assert.equal(lm('abcd', '[97, 98, 99, 100]').encoding, 'as character codes', 'spaces after commas'); }
  const gz = zlib.gzipSync(Buffer.from('{"t":"hello"}'));
  const fromEntries = decodeBody({ entries: [{ bytes: gz.toString('base64') }] }); assert.equal(fromEntries.decoded, true); assert.equal(fromEntries.decoded_text, '{"t":"hello"}'); assert.equal(fromEntries.bytes_source, 'post-data-entries');
  assert.equal(decodeBody({ text: gz.toString('latin1') }).decoded_text, '{"t":"hello"}', 'a binary body the browser gave as single-byte text');
  assert.equal(decodeBody({ entries: [{ bytes: zlib.deflateSync(Buffer.from('abcdefghij')).toString('base64') }] }).format, 'zlib');
  assert.equal(decodeBody({ text: '{"a":1,"b":2}' }), null, 'plain text is not decoded'); assert.equal(decodeBody({ text: '(Sorry, text)' }), null, 'text that starts like a zlib header');
  const bad = Buffer.from(gz); bad[bad.length - 6] ^= 1; assert.equal(decodeBody({ entries: [{ bytes: bad.toString('base64') }] }).decoded, false, 'a damaged gzip body from exact bytes is reported'); assert.equal(decodeBody({ text: bad.toString('latin1') }), null, 'but not when the bytes came from text');
  assert.equal(decodeBody({ base64: zlib.gzipSync(Buffer.from('frame')).toString('base64') }).bytes_source, 'frame-payload-base64');
  // replay-style shapes: a stream after lines of text, raw deflate, base64 of gzip/zlib inside text
  const { decodeBodies, decodedWhere } = require('../app/body-decoder'); const NL = String.fromCharCode(10); const snap = JSON.stringify({ v: 'the snapshot text here' });
  const env = Buffer.concat([Buffer.from('{"event_id":"a"}' + NL + '{"type":"replay_recording"}' + NL), zlib.deflateSync(snap), Buffer.from(NL + '{"next":1}')]);
  const e1 = decodeBodies({ entries: [{ bytes: env.toString('base64') }] }); assert.equal(e1.length, 1); assert.equal(e1[0].found_at, 'after text'); assert.equal(e1[0].decoded_text, snap); assert.equal(e1[0].compressed_offset, env.indexOf(zlib.deflateSync(snap)));
  assert.equal(decodedWhere(e1[0]), 'in a zlib-compressed part of the body, after ' + e1[0].compressed_offset + ' bytes of text');
  const r1 = decodeBodies({ entries: [{ bytes: zlib.deflateRawSync(snap).toString('base64') }] }); assert.equal(r1.length, 1); assert.equal(r1[0].format, 'deflate-raw'); assert.equal(r1[0].checksum_verified, false); assert.equal(r1[0].decoded_text, snap);
  assert.equal(decodeBodies({ text: zlib.deflateRawSync(snap).toString('latin1') }).length, 0, 'raw deflate is decoded only from exact bytes');
  assert.equal(decodeBodies({ entries: [{ bytes: Buffer.concat([zlib.deflateRawSync(snap), Buffer.from('zz')]).toString('base64') }] }).length, 0, 'raw deflate that does not end at the end of the body is not decoded');
  const b1 = decodeBodies({ text: JSON.stringify({ d: zlib.gzipSync(snap).toString('base64') }) }); assert.equal(b1.length, 1); assert.equal(b1[0].found_at, 'base64 text'); assert.equal(b1[0].decoded_text, snap);
  assert.equal(decodedWhere({ ...b1[0], transport: 'websocket' }), 'in base64-encoded gzip-compressed data in a socket frame');
  assert.equal(decodeBodies({ text: 'x=' + zlib.deflateSync(snap).toString('base64'), textOnly: true })[0].decoded_text, snap, 'a text frame holding base64 of zlib');
  assert.equal(decodeBodies({ text: JSON.stringify({ a: 'plain text body', id: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo' }) }).length, 0, 'plain text and base64 of text are not decoded here');
  { const crypto = require('node:crypto'); let n = 0; for (let i = 0; i < 3000; i++) n += decodeBodies({ entries: [{ bytes: crypto.randomBytes(10 + (i % 300)).toString('base64') }] }).length; assert.equal(n, 0, 'random bytes are not decoded'); }
  { const L = require('../app/lz-string'); const crypto = require('node:crypto'); const lzs = JSON.stringify({ keys: 'typed text here 123' });
    for (let i = 0; i < 300; i++) { const t = i % 2 ? crypto.randomBytes(1 + i).toString('hex') : 'xé中'.repeat(i % 9 + 1); assert.equal(L.decompressFromBase64(L.compressToBase64(t)), t); assert.equal(L.decompressFromEncodedURIComponent(L.compressToEncodedURIComponent(t)), t); }
    let fp = 0; for (let i = 0; i < 3000; i++) if (L.verifiedLz(crypto.randomBytes(18 + (i % 90)).toString('base64').replace(/=+$/, ''))) fp += 1; assert.equal(fp, 0, 'random base64 is not taken for LZ-string');
    const lf = decodeBodies({ text: 'data=' + encodeURIComponent(L.compressToBase64(lzs)) + '&compression=lz64' }); assert.equal(lf.length, 1); assert.equal(lf[0].format, 'lz-string'); assert.equal(lf[0].decoded_text, lzs); assert.equal(lf[0].checksum_verified, false); assert.equal(lf[0].url_decoded_first, true);
    assert.equal(decodedWhere({ ...lf[0], part: 'address' }), 'in base64-encoded lz-string-compressed data in the address');
    const run = L.compressToBase64(lzs); const changed = run.slice(0, 5) + (run[5] === 'A' ? 'B' : 'A') + run.slice(6); assert.equal(decodeBodies({ text: changed }).filter((x) => x.decoded_text === lzs).length, 0, 'a changed LZ-string run is not taken for the original'); }
  const bad2 = Buffer.from(env); bad2[env.length - 14] ^= 1; assert.equal(decodeBodies({ entries: [{ bytes: bad2.toString('base64') }] }).length, 0, 'a damaged stream after text is not reported');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch' }));
// a typed secret as a whole path segment or host-name label (DNS-style exfiltration); exact segments only, 8+ characters, the part withheld
{ const a = new SecretWatch(); const PW = 'Kq7vPz2mWx'; a.note('TA', { label: 'Password', value: PW, value_hash: 'hpw', sensitive: true });
  a.note('TB', { label: 'PIN', value: '2024', value_hash: 'hpin', sensitive: true });
  const hex = Buffer.from(PW).toString('hex');
  const seg = a.addressMatch({ tabId: 'TA', url: 'https://collect.example/k/' + encodeURIComponent(PW) + '/x.gif', refEventId: 'R1' });
  assert.equal(seg.length, 1); assert.equal(seg[0].where, 'in a path segment of the address'); assert.equal(seg[0].host, 'collect.example'); assert.ok(!JSON.stringify(seg).includes(PW), 'the path segment is withheld');
  const lab = a.addressMatch({ tabId: 'TA', url: 'https://' + hex + '.d.exfil.example/p.png', refEventId: 'R2' });
  assert.equal(lab.length, 1); assert.equal(lab[0].encoding, 'hex'); assert.equal(lab[0].host, 'exfil.example'); assert.ok(!JSON.stringify(lab).includes(hex), 'the host label is withheld');
  const b64 = a.addressMatch({ tabId: 'TA', url: 'https://c.example/u/' + Buffer.from(PW).toString('base64url'), refEventId: 'R3' }); assert.match(b64[0].encoding, /^base64/);
  assert.deepEqual(a.addressMatch({ tabId: 'TA', url: 'https://c.example/u/' + PW + 'extra', refEventId: 'R4' }), [], 'part of a segment does not count');
  assert.deepEqual(a.addressMatch({ tabId: 'TB', url: 'https://news.example/2024/11/story', refEventId: 'R5' }), [], 'values under 8 characters are not matched in addresses');
  assert.deepEqual(a.addressMatch({ tabId: 'TA', url: 'data:text/plain,' + PW, refEventId: 'R6' }), [], 'data: addresses never leave the browser');
  const own = a.addressMatch({ tabId: 'TA', url: 'https://' + PW.toLowerCase() + '.example/', refEventId: 'R7' }); assert.equal(own[0].host.charAt(0), '[', 'a registrable label holding the value is withheld entirely'); }
console.log(JSON.stringify({ ok: true, test: 'secret-watch address segments' }));
// review: no finding names a path or host that holds the value; the page's own site is skipped; a request seen before the value arrived is checked again
{ const w = new SecretWatch(); const PW = 'Hunter2Secret!'; const hex = Buffer.from(PW).toString('hex'); w.note('T', { label: 'Password', value: PW, value_hash: 'h', sensitive: true, pageUrl: 'https://shop.example/login' });
  const all = [].concat(w.outgoing({ tabId: 'T', where: 'in the address', text: '?k=' + encodeURIComponent(PW), url: 'https://evil.example/p/' + encodeURIComponent(PW) + '/x.gif?k=' + encodeURIComponent(PW), refEventId: 'R1' }),
    w.addressMatch({ tabId: 'T', url: 'https://evil.example/p/' + encodeURIComponent(PW) + '/x.gif', refEventId: 'R1' }), w.outgoing({ tabId: 'T', where: 'in the body', text: 'x=' + PW, url: 'https://' + hex + '.evil.example/u', refEventId: 'R3' }));
  assert.ok(all.length >= 3 && !JSON.stringify(all).includes(PW) && !JSON.stringify(all).includes(hex) && !JSON.stringify(all).includes(encodeURIComponent(PW)), JSON.stringify(all.map((f) => [f.url, f.host])));
  assert.deepEqual(w.addressMatch({ tabId: 'T', url: 'https://shop.example/account/' + encodeURIComponent(PW) + '/x', refEventId: 'R2' }), [], 'the page’s own site is not reported');
  const w2 = new SecretWatch(); w2.note('T', { label: 'Password', value: 'Kq7vPz2m', sensitive: true }); assert.deepEqual(w2.addressMatch({ tabId: 'T', url: 'https://evil.example/k/Kq7vPz2mWx/a', refEventId: 'R9' }), []);
  assert.equal(w2.note('T', { label: 'Password', value: 'Kq7vPz2mWx', sensitive: true }).filter((f) => /path segment/.test(f.where)).length, 1, 'found when the value arrives after the request');
  const w3 = new SecretWatch(); w3.note('T', { label: 'Code', value: 'Kq7vPz2mWx', sensitive: true }); assert.match(w3.addressMatch({ tabId: 'T', url: 'https://e.example/a/' + Buffer.from('Kq7vPz2mWx').toString('base64') + '=/', refEventId: 'R10' })[0].encoding, /^base64/, 'padded base64 segment');
  const w4 = new SecretWatch(); w4.note('T', { label: 'Code', value: 'deadbeef99', sensitive: true }); assert.match(w4.addressMatch({ tabId: 'T', url: 'https://e.example/a/DEADBEEF99', refEventId: 'R11' })[0].encoding, /without case/); }
console.log(JSON.stringify({ ok: true, test: 'secret-watch address review' }));

// Key logs (Shift and Backspace in what the logger saw), text written backwards, and base64 two levels deep.
{
  const { matchPayload } = require('../app/secret-watch'); const pw = 'Fwr.Q7k2-Test@Pass'; const b = (s) => Buffer.from(s).toString('base64'); const rev = (s) => s.split('').reverse().join('');
  const keys = []; for (const ch of pw) { if (/[A-Z@]/.test(ch)) keys.push('Shift'); keys.push(ch); if (keys.length === 7) keys.push('x', 'Backspace'); }
  const KL = 'as a key log (key names such as Shift left out, Backspace applied)'; const rec = JSON.stringify({ u: 'someone', p: pw });
  const full = (text) => { const m = matchPayload(pw, { text }); return m && m.matched === pw.length ? m.encoding : null; };
  assert.equal(full(JSON.stringify({ log: keys })), KL, 'an array of keys');
  assert.equal(full(JSON.stringify(keys.map((k, i) => ({ key: k, t: i * 90 })))), KL, 'an array of {key} objects');
  assert.equal(full(keys.join('')), KL, 'the keys joined, with the names written in');
  assert.equal(full('k=' + encodeURIComponent(keys.map((k) => (k.length > 1 ? '[' + k.toUpperCase() + ']' : k)).join(''))), KL, 'names in brackets, form-encoded');
  assert.equal(full(keys.join(', ')), KL, 'a comma list');
  assert.equal(full(JSON.stringify({ k: pw.split('') })), KL, 'an array of characters');
  assert.equal(full(JSON.stringify({ d: rev(b(rec)) })), 'inside reversed base64');
  assert.match(full(JSON.stringify({ d: b(b(rec)) })), /inside base64$/, 'base64 of base64');
  assert.match(full(JSON.stringify({ d: Buffer.from(b(rec)).toString('hex') })), /inside hex$/, 'hex of base64');
  assert.equal(full(JSON.stringify({ x: rev(pw) })), 'written backwards');
  // a rewritten view counts only for the whole value: part of it could be made by the rewriting
  assert.equal(matchPayload(pw, { text: JSON.stringify({ log: keys.slice(0, 12) }) }), null, 'part of a key log is not reported');
  assert.equal(matchPayload(pw, { text: rev(pw.slice(0, 12)) }), null, 'part of the value backwards is not reported');
  assert.equal(matchPayload('Shiftwork9', { text: 'Shiftwork9' }).encoding, 'as written', 'a value holding a key name is still found as written');
  assert.equal(matchPayload('abcdefghij', { text: 'abcdTabefgh and Alternative' }), null, 'removing a key name from ordinary text never yields part of a value');
  // long bodies: no crash (a string spread into one call overflowed the stack), and quick
  // CPU time of this process, not wall-clock time: other processes on the machine stretch wall-clock time
  { const big = 'Shift' + 'a'.repeat(400000) + 'Backspace'; const c0 = process.cpuUsage(); assert.equal(matchPayload(pw, { text: big }), null); const c = process.cpuUsage(c0); const ms = (c.user + c.system) / 1000; assert.ok(ms < 3000, 'quick on a 400 KB body: ' + Math.round(ms) + ' ms of CPU time'); }
  { const crypto = require('node:crypto'); let n = 0; for (let i = 0; i < 2000; i++) { const text = crypto.randomBytes(20 + (i % 400)).toString(i % 2 ? 'base64' : 'hex'); if (matchPayload(crypto.randomBytes(8).toString('base64url').slice(0, 10), { text })) n += 1; } assert.equal(n, 0, 'random payloads do not match random values'); }
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch key logs, backwards and nested' }));

// Key logs of physical keys (KeyboardEvent.code names, keyCode and which numbers): no letter case, shifted symbols as their keys.
{
  const { matchPayload } = require('../app/secret-watch'); const { foldKeys } = require('../lib/case-model'); const pw = 'Fwr.Q7k2-Test@Pass';
  const PHYS = 'as a key log of physical keys (key codes: compared without letter case, a shifted symbol as its key, US layout)';
  const CODE = { '.': 'Period', '-': 'Minus', '@': 'Digit2' }; const KC = { '.': 190, '-': 189, '@': 50 }; const codes = []; const kcs = [];
  [...pw].forEach((ch, i) => { if (/[A-Z@]/.test(ch)) { codes.push('ShiftLeft'); kcs.push(16); } codes.push(/[a-z]/i.test(ch) ? 'Key' + ch.toUpperCase() : /\d/.test(ch) ? 'Digit' + ch : CODE[ch]); kcs.push(/[a-z]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : /\d/.test(ch) ? ch.charCodeAt(0) : KC[ch]); if (i === 4) { codes.push('KeyX', 'Backspace'); kcs.push(88, 8); } });
  const full = (text) => { const m = matchPayload(pw, { text }); return m && m.matched === pw.length ? m.encoding : null; };
  assert.equal(foldKeys(pw), 'fwr.q7k2-test2pass'); assert.equal(foldKeys('ünï'), null, 'a character not on a US keyboard: no folded form');
  assert.equal(full(JSON.stringify({ log: codes })), PHYS, 'an array of code names');
  assert.equal(full(JSON.stringify(codes.map((c, i) => ({ code: c, t: i })))), PHYS, 'an array of {code} objects');
  assert.equal(full(codes.join('')), PHYS, 'code names run together');
  assert.equal(full(codes.join(' ')), PHYS, 'code names with spaces');
  assert.equal(full(JSON.stringify({ k: kcs })), PHYS, 'an array of keyCode numbers');
  assert.equal(full(JSON.stringify(kcs.map((k) => ({ which: k })))), PHYS, 'an array of {which} objects');
  assert.equal(full('w=' + kcs.join(',')), PHYS, 'a comma list of numbers');
  assert.equal(full(JSON.stringify({ d: Buffer.from(JSON.stringify(kcs)).toString('base64') })), PHYS + ', inside base64', 'inside base64');
  assert.equal(matchPayload(pw, { text: JSON.stringify({ k: kcs.slice(0, 14) }) }), null, 'part of a physical key log is not reported');
  assert.equal(matchPayload(pw, { text: JSON.stringify({ k: kcs.slice(0, 10).concat([999], kcs.slice(10)) }) }), null, 'a token that is not a key ends the run');
  assert.equal(matchPayload('ünïcødé-x', { text: JSON.stringify({ k: [85, 78, 73, 67, 79, 68, 69, 189, 88] }) }), null, 'a value with characters off the keyboard is not folded');
  { const crypto = require('node:crypto'); let n = 0; for (let i = 0; i < 2000; i++) { const nums = Array.from({ length: 30 + (i % 300) }, () => 48 + crypto.randomInt(0, 43)); if (matchPayload(crypto.randomBytes(8).toString('base64url').slice(0, 9), { text: i % 2 ? JSON.stringify(nums) : nums.join(',') })) n += 1; } assert.equal(n, 0, 'random key-code arrays do not match random values'); }
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch physical key logs' }));

// XOR with a repeating key the recorder works out from the value; letters shifted (ROT13, Caesar, ROT47); and a value
// holding a quote, a backslash or a tab inside JSON, where those characters are written escaped.
{
  const { matchPayload } = require('../app/secret-watch'); const pw = 'Fwr.Q7k2-Test@Pass'; const rec = JSON.stringify({ u: 'someone', p: pw, t: 1764300000 });
  const Q = String.fromCharCode(34), BS = String.fromCharCode(92), TAB = String.fromCharCode(9);
  const xor = (s, key) => { let o = ''; for (let i = 0; i < s.length; i++) o += String.fromCharCode(s.charCodeAt(i) ^ key.charCodeAt(i % key.length)); return o; };
  const b64 = (bin) => Buffer.from(bin, 'latin1').toString('base64'); const hex = (bin) => Buffer.from(bin, 'latin1').toString('hex');
  const rot = (s, n) => s.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - b + n) % 26 + b); });
  const rot47 = (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) - 33 + 47) % 94)));
  const full = (text, v) => { const m = matchPayload(v || pw, { text }); return m && m.matched === (v || pw).length ? m.encoding : null; };
  assert.equal(full(JSON.stringify({ d: b64(xor(rec, 'k3y')) })), 'XOR with a repeating 3-byte key (worked out from the typed value), inside base64');
  assert.equal(full('d=' + encodeURIComponent(b64(xor(rec, 'Z')))), 'XOR with a repeating 1-byte key (worked out from the typed value), inside base64');
  assert.equal(full(JSON.stringify({ h: hex(xor(rec, 'Sk1mm3r!')) })), 'XOR with a repeating 8-byte key (worked out from the typed value), inside hex');
  assert.equal(full(JSON.stringify({ r: xor(rec, 'q') })), 'XOR with a repeating 1-byte key (worked out from the typed value)', 'raw, in a JSON string');
  assert.equal(full(JSON.stringify({ d: b64(xor(rec, 'a-17-byte-key-xyz')) })), null, 'a key longer than the value allows to confirm is not claimed');
  assert.equal(full(JSON.stringify({ v: rot(pw, 13) })), 'with its letters shifted 13 places (ROT13)');
  assert.equal(full(JSON.stringify({ v: rot(pw, 3) })), 'with its letters shifted 3 places (a Caesar shift)');
  assert.equal(full(JSON.stringify({ v: rot47(pw) })), 'as ROT47 (printable characters shifted 47 places), inside a JSON string (its escapes undone)');
  for (const v of ['Ab' + Q + 'cd3fgh!', 'C:' + BS + 'Users' + BS + 'x9', 'Tab' + TAB + 'here9x']) assert.equal(full(JSON.stringify({ p: v }), v), 'inside a JSON string (its escapes undone)', JSON.stringify(v));
  { const rec2 = JSON.stringify({ q: '???>>>???', p: pw }); const b2 = Buffer.from(rec2).toString('base64'); assert.ok(b2.includes('/')); const text = JSON.stringify({ d: b2.split('/').join('@@') }).split('@@').join(BS + '/'); assert.equal(full(text), 'inside base64, inside a JSON string (its escapes undone)', 'base64 with its slashes escaped as PHP writes them'); }
  { const m = matchPayload('Ab' + Q + 'cd3fgh!x', { text: JSON.stringify({ p: 'Ab' + Q + 'cd3fg' }) }); assert.ok(m && m.matched === 8, 'part of a value counts in a JSON string, as it does as written: ' + JSON.stringify(m)); }
  // a value made of one repeated byte or pattern is never taken as XOR of a run of equal bytes
  assert.equal(matchPayload('abababababab', { text: JSON.stringify({ z: Buffer.alloc(400).toString('base64') }) }), null);
  assert.equal(matchPayload('Qx7pLm2Vw9Kz', { text: JSON.stringify({ z: Buffer.alloc(400).toString('base64') }) }), null, 'zeros XOR a value are the value itself, which is not there');
  { const crypto = require('node:crypto'); let n = 0; for (let i = 0; i < 600; i++) { const text = i % 2 ? JSON.stringify({ d: crypto.randomBytes(60 + i).toString('base64') }) : crypto.randomBytes(60 + i).toString('hex'); if (matchPayload(crypto.randomBytes(9).toString('base64url').slice(0, 12), { text })) n += 1; } assert.equal(n, 0, 'random bytes are not taken as XOR of random values'); }
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch XOR, letter shifts and JSON escapes' }));

// LZ-string's UTF-16 forms (compressToUTF16, compress) as a text body or inside a JSON string, decoded only when they
// round-trip; random wide text is not taken for them.
{
  const lz = require('../app/lz-string'); const { decodeBodies, decodedWhere } = require('../app/body-decoder');
  const rec = JSON.stringify({ events: [{ type: 3, data: { text: 'Fwr.Test.q7k2@example.invalid' } }], pad: 'y'.repeat(300) });
  assert.equal(lz.decompressFromUTF16(lz.compressToUTF16(rec)), rec); assert.equal(lz.decompressRaw(lz.compressRaw(rec)), rec);
  const one = (text) => { const f = decodeBodies({ text, textOnly: true }); return f.length === 1 ? f[0] : null; };
  const a = one(lz.compressToUTF16(rec)); assert.ok(a && a.lz_alphabet === 'utf-16' && a.decoded_text === rec && a.checksum_verified === false); assert.equal(decodedWhere(a), 'in lz-string-compressed text (its UTF-16 form) in the body');
  const b = one(JSON.stringify({ d: lz.compressRaw(rec) })); assert.ok(b && b.lz_alphabet === 'raw utf-16' && b.decoded_text === rec); assert.equal(decodedWhere({ ...b, transport: 'websocket' }), 'in lz-string-compressed text (its UTF-16 form) in a JSON string in a socket frame');
  assert.equal(one(lz.compressToUTF16(rec).slice(0, -3)), null, 'a cut stream does not round-trip and is not reported');
  { const crypto = require('node:crypto'); let n = 0; for (let i = 0; i < 1500; i++) { let s = ''; for (let j = 0; j < 12 + (i % 200); j++) s += String.fromCharCode(0x100 + crypto.randomInt(0, 0x7000)); if (decodeBodies({ text: i % 2 ? s : JSON.stringify({ d: s }), textOnly: true }).length) n += 1; } assert.equal(n, 0, 'random wide text is not decoded'); }
}
console.log(JSON.stringify({ ok: true, test: 'LZ-string UTF-16 forms' }));

// Typed text a script wrote to storage or a cookie (a key logger buffering), in the forms payloads are read in; a write
// seen before the field's value arrives is matched when it does; one report per field, store and key, and one more once it is whole.
{
  const { SecretWatch } = require('../app/secret-watch'); const pw = 'Fwr.Q7k2-Test@Pass';
  const w = new SecretWatch(); w.note('T', { label: 'Password', value: pw, value_hash: 'h1', sensitive: true });
  const keys = []; for (const ch of pw) { if (/[A-Z@]/.test(ch)) keys.push('Shift'); keys.push(ch); }
  const a = w.stored({ tabId: 'T', kind: 'storage', store: 'localStorage', key: 'k1', text: JSON.stringify({ log: keys }) });
  assert.equal(a.length, 1); assert.equal(a[0].kind, 'stored'); assert.equal(a[0].whole_value, true); assert.match(a[0].encoding, /^as a key log/); assert.equal(a[0].store, 'localStorage'); assert.equal(a[0].key, 'k1');
  assert.ok(!JSON.stringify(a).includes(pw), 'the value is never in the finding'); assert.match(a[0].note, /^The text typed into "Password" [(]18 characters[)] was written by a script to localStorage key "k1"/);
  assert.equal(w.stored({ tabId: 'T', kind: 'storage', store: 'localStorage', key: 'k1', text: JSON.stringify({ log: keys }) }).length, 0, 'reported once per key');
  const b = w.stored({ tabId: 'T', kind: 'cookie', store: 'document.cookie', key: 'c', text: Buffer.from(JSON.stringify({ p: pw })).toString('base64') }); assert.equal(b.length, 1); assert.match(b[0].note, /the cookie "c"/);
  assert.equal(w.stored({ tabId: 'OTHER', kind: 'storage', store: 'localStorage', key: 'k1', text: pw }).length, 0, 'another tab');
  assert.equal(w.stored({ tabId: 'T', kind: 'storage', store: 'localStorage', key: 'x', text: 'nothing typed here' }).length, 0);
  // the write first, then the field: found when the value arrives; a partial value, then the whole one
  const w2 = new SecretWatch(); assert.deepEqual(w2.stored({ tabId: 'T', kind: 'storage', store: 'sessionStorage', key: 'buf', text: 'Fwr.Q7k2' }), []);
  const p1 = w2.note('T', { label: 'Password', value: 'Fwr.Q7k2', sensitive: true }).filter((f) => f.kind === 'stored'); assert.equal(p1.length, 1); assert.equal(p1[0].whole_value, true);
  const w4 = new SecretWatch(); w4.note('T', { label: 'Password', value: pw, sensitive: true }); const p2 = w4.stored({ tabId: 'T', kind: 'storage', store: 'sessionStorage', key: 'buf2', text: 'Fwr.Q7k2-Te' });
  assert.ok(p2.length === 1 && p2[0].whole_value === false && p2[0].matched_chars === 11, 'the first 11 characters: ' + JSON.stringify(p2)); assert.match(p2[0].note, /^The first 11 characters of the text typed into/); const p3 = w4.stored({ tabId: 'T', kind: 'storage', store: 'sessionStorage', key: 'buf2', text: pw }); assert.ok(p3.length === 1 && p3[0].whole_value === true, 'reported once more when whole'); assert.equal(w4.stored({ tabId: 'T', kind: 'storage', store: 'sessionStorage', key: 'buf2', text: pw }).length, 0);
  // an ordinary field is matched too
  const w3 = new SecretWatch(); w3.note('T', { label: 'Search', value: 'quarterly invoice', sensitive: false }); const o = w3.stored({ tabId: 'T', kind: 'storage', store: 'localStorage', key: 'recent', text: JSON.stringify(['quarterly invoice']) });
  assert.equal(o.length, 1); assert.equal(o[0].sensitive, false); assert.equal(o[0].encoding, 'as written');
}
// one address per character, asked for once (stylesheet rules that load an image per character): a character typed again makes no
// new request, and the run goes on past it; the run is then never "the whole value"; flush() at finish reports the run that grew
{ const w = new SecretWatch(); const typed = 'aXbXcXdXeXfg'; let out = []; const loaded = new Set();
  for (let i = 1; i <= typed.length; i++) { out = out.concat(w.note('T9', { label: 'Password', value: typed.slice(0, i), value_hash: 'h' + i })); const ch = typed[i - 1]; if (!loaded.has(ch)) { loaded.add(ch); out = out.concat(w.outgoing({ tabId: 'T9', where: 'in the address', text: '?c=' + encodeURIComponent(ch), url: 'https://css.example/k?c=' + encodeURIComponent(ch), refEventId: 'C' + i, initiator: { type: 'parser', url: 'https://css.example/kl.css?v=1' } })); } }
  const pk = out.filter((f) => /^one character per request/.test(f.encoding)); assert.ok(pk.length >= 2, JSON.stringify(pk.map((f) => f.matched_chars)));
  assert.deepEqual(pk.map((f) => [f.matched_chars, f.repeats_not_sent]), [[5, 1], [10, 4]], 'first at 4 characters sent (5 typed, one again), then when the run doubled'); const last = pk[pk.length - 1]; assert.equal(last.whole_value, false); assert.match(last.encoding, /characters typed again not sent again/);
  assert.deepEqual(last.initiator, { type: 'parser', url: 'https://css.example/kl.css' }, 'the initiator Chromium reported, without its query'); assert.match(last.note, /made by the document or stylesheet at https:[/][/]css[.]example[/]kl[.]css/);
  const fin = w.flush(); assert.equal(fin.length, 1, 'the run grew to 12 after the report at 8'); assert.equal(fin[0].matched_chars, 12); assert.equal(fin[0].repeats_not_sent, 4, 'X typed again four times'); assert.equal(fin[0].reported_at_finish, true); assert.equal(fin[0].whole_value, false);
  assert.deepEqual(w.flush(), [], 'nothing new at a second flush');
  for (const f of pk.concat(fin)) assert.ok(!JSON.stringify(f).includes('aXbX'), 'no finding holds the characters');
  // a character never sent before breaks the run: only repeats of characters already sent are bridged
  const w2 = new SecretWatch(); let o2 = []; const t2 = 'abcdZefgh';
  for (let i = 1; i <= t2.length; i++) { o2 = o2.concat(w2.note('T8', { label: 'Password', value: t2.slice(0, i), value_hash: 'h' + i })); const ch = t2[i - 1]; if (ch !== 'Z') o2 = o2.concat(w2.outgoing({ tabId: 'T8', where: 'in the address', text: '?c=' + ch, url: 'https://css.example/k', refEventId: 'D' + i })); }
  assert.ok(o2.concat(w2.flush()).filter((f) => /^one character per request/.test(f.encoding)).every((f) => f.matched_chars === 4 && !f.repeats_not_sent), 'runs of 4 on each side of the unsent new character');
  // the character in the last part of the address path (url(/k/a.gif)): checked for one key per request only, and the finding's
  // address withholds that part; such an item never feeds the whole-value, hash or in-pieces matchers
  const { pathKey } = require('../app/secret-watch');
  const w3 = new SecretWatch(); let o3 = []; const t3 = 'Sx@1Sx@2'; const got = new Set();
  for (let i = 1; i <= t3.length; i++) { o3 = o3.concat(w3.note('T7', { label: 'Password', value: t3.slice(0, i), value_hash: 'h' + i })); const ch = t3[i - 1]; if (!got.has(ch)) { got.add(ch); const u = 'https://css.example/k/' + encodeURIComponent(ch) + '.gif'; o3 = o3.concat(w3.outgoing({ tabId: 'T7', where: 'in the last part of the address path', text: pathKey(u), url: u, refEventId: 'P' + i, keyOnly: true })); } }
  const p3 = o3.concat(w3.flush()).filter((f) => /^one character per request/.test(f.encoding)); const top3 = p3[p3.length - 1];
  assert.ok(top3 && top3.matched_chars === 8 && top3.repeats_not_sent === 3, JSON.stringify(p3.map((f) => [f.matched_chars, f.repeats_not_sent])));
  assert.equal(top3.where, 'in the last part of the address path'); assert.equal(top3.url, 'https://css.example/k/[withheld]', 'the path part that carried the character is withheld');
  for (const f of p3) assert.ok(!JSON.stringify(f).includes('k/S') && !JSON.stringify(f).includes('%40'), 'no finding holds a typed character');
  assert.ok(!o3.some((f) => !/^one character per request/.test(f.encoding || '')), 'path items feed nothing but one key per request: ' + JSON.stringify(o3.map((f) => f.encoding)));
  // a value typed whole into a path segment of 4 characters or fewer is not claimed through the path item
  const w5 = new SecretWatch(); w5.note('T5', { label: 'PIN', value: '4821', value_hash: 'h' }); assert.deepEqual(w5.outgoing({ tabId: 'T5', where: 'in the last part of the address path', text: '4821', url: 'https://x.example/p/4821', refEventId: 'Q', keyOnly: true }), []);
  // an endpoint whose name is short (/api/k) never joins a run built from other payloads: path items run apart, per host and directory
  { const w6 = new SecretWatch(); let o6 = []; const t6 = 'aKbcdefg';
    for (let i = 1; i <= t6.length; i++) { o6 = o6.concat(w6.note('T6', { label: 'Password', value: t6.slice(0, i), value_hash: 'h' + i })); const ch = t6[i - 1];
      if (ch === 'K') { const u = 'https://h.example/api/k?v=1'; o6 = o6.concat(w6.outgoing({ tabId: 'T6', where: 'in the last part of the address path', text: pathKey(u), url: u, refEventId: 'R' + i, keyOnly: true })); }
      else o6 = o6.concat(w6.outgoing({ tabId: 'T6', where: 'in the address', text: '?c=' + ch, url: 'https://h.example/api/kk?c=' + ch, refEventId: 'R' + i })); }
    const all6 = o6.concat(w6.flush()).filter((f) => /^one character per request/.test(f.encoding));
    assert.ok(all6.length && all6.every((f) => f.where === 'in the address' && f.url === 'https://h.example/api/kk'), 'runs only from the query endpoint: ' + JSON.stringify(all6.map((f) => [f.where, f.url, f.matched_chars]))); }
  // a bare query (a font face per character: url(/f?a), url(/f?%40)): the value is read without its "?" and decoded
  { const w7 = new SecretWatch(); let o7 = []; const t7 = 'ab@c d.e'; const seen7 = new Set();
    for (let i = 1; i <= t7.length; i++) { o7 = o7.concat(w7.note('T7b', { label: 'Card number', value: t7.slice(0, i), value_hash: 'h' + i })); const ch = t7[i - 1]; if (!seen7.has(ch)) { seen7.add(ch); const u = 'https://font.example/f?' + encodeURIComponent(ch); o7 = o7.concat(w7.outgoing({ tabId: 'T7b', where: 'in the address', text: u.slice(u.indexOf('?')), url: u, refEventId: 'F' + i })); } }
    const top7 = o7.concat(w7.flush()).filter((f) => /^one character per request/.test(f.encoding)).pop(); assert.ok(top7 && top7.matched_chars === 8, 'every character, "@" and the space included: ' + JSON.stringify(top7 && [top7.matched_chars, top7.repeats_not_sent])); }
  // a WebRTC STUN or TURN server whose host name holds the typed value (RTCPeerConnection iceServers): matched like a DNS hint, the
  // finding names the scheme and withholds the host; a server on the page's own site is not reported
  { const w8 = new SecretWatch(); const v8 = 'Fwr.Test.q7k2@example.invalid'; w8.note('T8b', { label: 'Password', value: v8, value_hash: 'h', pageUrl: 'https://bank.example/login' });
    const hex8 = Buffer.from(v8).toString('hex'); const f8 = w8.addressMatch({ tabId: 'T8b', url: 'https://' + hex8 + '.collector.test/', refEventId: 'PC1', ice: 'stun' });
    assert.equal(f8.length, 1); assert.equal(f8[0].where, 'in a host-name label of a WebRTC STUN server address'); assert.equal(f8[0].encoding, 'hex'); assert.equal(f8[0].url, 'stun:[host withheld]'); assert.equal(f8[0].host, 'collector.test'); assert.equal(f8[0].ice_scheme, 'stun');
    assert.ok(!JSON.stringify(f8[0]).includes(hex8.slice(0, 12)), 'the finding holds no form of the value'); assert.match(f8[0].note, /gave to RTCPeerConnection/);
    assert.deepEqual(w8.addressMatch({ tabId: 'T8b', url: 'https://' + hex8 + '.bank.example/', refEventId: 'PC2', ice: 'turn' }), [], 'the page’s own site'); }
  // a path segment that is the value with a file extension (/b/<base64 of the value>.gif) is the value
  { const w9 = new SecretWatch(); const v9 = 'Fwr.Test.q7k2@example.invalid'; w9.note('T9b', { label: 'Password', value: v9, value_hash: 'h' });
    const f9 = w9.addressMatch({ tabId: 'T9b', url: 'https://img.collector.test/b/' + Buffer.from(v9).toString('base64') + '.gif', refEventId: 'B1' });
    assert.ok(f9.length === 1 && f9[0].encoding === 'base64' && f9[0].where === 'in a path segment of the address' && /[[]path withheld/.test(f9[0].url), JSON.stringify(f9.map((f) => [f.encoding, f.url]))); }
  // a short value (under 8 characters) counts only as a whole token: a 4-digit code inside a longer number is not the code
  { const { matchPayload: mp } = require('../app/secret-watch'); assert.equal(mp('4821', { text: 'id=99482177&x=1' }), null, 'inside a longer number');
    assert.equal((mp('4821', { text: 'pin=4821&x=1' }) || {}).matched, 4, 'as a value of its own'); assert.equal((mp('hunter2pass', { text: 'xxhunter2passyy' }) || {}).matched, 11, 'a longer value still counts inside text'); }
  assert.equal(pathKey('https://x.example/k/..gif'), '.'); assert.equal(pathKey('https://x.example/k/%40.gif'), '@'); assert.equal(pathKey('https://x.example/'), null); assert.equal(pathKey('https://x.example/assets/library.js'), null);
}
// Web Crypto: the output of an encrypt call whose input held a typed password is found where it leaves, in the forms a page writes
// it (base64 as is, URL-encoded in an address, with its slashes JSON-escaped, base64url, hex in either case), and nothing is found
// for other bytes or for an output whose input held no typed text
{
  const w = new SecretWatch(); const PW = 'Cipher.Check-77x';
  w.note('T1', { label: 'Password', value: PW, sensitive: true });
  const out = Buffer.from([0xfb, 0xff, 0xbf, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee]); // base64 has + and /
  const b = out.toString('base64').replace(/=+$/, ''); assert.ok(/[+/]/.test(b));
  assert.deepEqual(w.encryptedInput('T1', 'nothing typed here at all'), [], 'an input without typed text');
  const mt = w.encryptedInput('T1', JSON.stringify({ user: 'someone', pass: PW })); assert.equal(mt.length, 1);
  const enc = w.encrypted({ tabId: 'T1', matches: mt, output: out, algorithm: 'AES-GCM', refEventId: 'E-enc' });
  assert.deepEqual(enc.map((f) => [f.kind, f.whole_value, f.algorithm, f.ref_event_id]), [['encrypted', true, 'AES-GCM', 'E-enc']]); assert.ok(!JSON.stringify(enc).includes(PW));
  const sent = (text, ref, where = 'in the body') => w.outgoing({ tabId: 'T1', where, text, url: 'https://collect.example/c', refEventId: ref }).filter((f) => f.encrypt_event_id === 'E-enc').map((f) => f.encoding);
  assert.match(sent(JSON.stringify({ d: b }), 'R1').join(), /Web Crypto \(AES-GCM\), the encrypted bytes written as base64$/);
  assert.match(sent('?d=' + encodeURIComponent(b), 'R2', 'in the address').join(), /written as base64, URL-encoded/, 'URL-encoded in a query');
  assert.match(sent('{"d":"' + b.replace(/\//g, '\\/') + '"}', 'R3').join(), /written as base64, with JSON-escaped slashes/, 'slashes written \\/');
  assert.match(sent('k=' + b.replace(/\+/g, '-').replace(/\//g, '_'), 'R4').join(), /written as base64url/);
  assert.match(sent('h=' + out.toString('hex').toUpperCase(), 'R5').join(), /written as hex/);
  assert.deepEqual(sent('d=' + Buffer.from(out.map((x) => x ^ 1)).toString('base64'), 'R6'), [], 'other bytes');
  // The output sent by another tab (a window the page opened) is found too, and names both tabs
  { const x = w.outgoing({ tabId: 'T2', where: 'in the body', text: b, url: 'https://collect.example/c', refEventId: 'R7' }).filter((f) => f.encrypt_event_id === 'E-enc'); assert.equal(x.length, 1, 'the output sent from another tab is found'); assert.equal(x[0].request_tab_id, 'T2'); assert.ok(/another tab [(]T2[)]/.test(x[0].note), x[0].note); assert.ok(!JSON.stringify(x).includes(PW)); }
  assert.ok(!JSON.stringify(sent(b, 'R8')).includes(PW));
}
// An encrypt call given the page's content; its output found in what is sent, before or after the call is reported
{ const { SecretWatch: SW, pageContentKind } = require('../app/secret-watch'); const crypto = require('node:crypto');
  const html = '<!doctype html><html><head><title>t</title></head><body>' + 'x'.repeat(400) + '</body></html>';
  assert.equal(pageContentKind(html), 'an HTML document'); assert.equal(pageContentKind('{"type":2,"data":{"node":{"childNodes":[{"tagName":"div"}]}}}' + ' '.repeat(300)), 'a serialized page tree (DOM)');
  assert.equal(pageContentKind('a sentence that is long enough to look at but is not any kind of page at all. '.repeat(5)), null); assert.equal(pageContentKind('<html></html>'), null, 'too short to say');
  const ct = crypto.randomBytes(200); const w = new SW();
  const before = w.outgoing({ tabId: 'T1', where: 'in the body', url: 'https://up.example/u', text: JSON.stringify({ d: ct.toString('base64') }), refEventId: 'R1' }); assert.equal(before.length, 0, 'nothing before the call is known');
  const f1 = w.encryptedContent({ tabId: 'T1', content: 'an HTML document', inputBytes: html.length, output: ct, algorithm: 'AES-GCM', refEventId: 'C1' });
  assert.equal(f1.length, 1); assert.equal(f1[0].kind, 'encrypted-content'); assert.equal(f1[0].ref_event_id, 'R1'); assert.equal(f1[0].encrypt_event_id, 'C1'); assert.equal(f1[0].host, 'up.example'); assert.ok(/^base64/.test(f1[0].encoding)); assert.ok(/an HTML document/.test(f1[0].note));
  const f2 = w.outgoing({ tabId: 'T2', where: 'in the body', url: 'https://up.example/v', text: 'x', bytes: Buffer.concat([Buffer.alloc(12, 7), ct]), refEventId: 'R2' }).filter((f) => f.kind === 'encrypted-content');
  assert.equal(f2.length, 1); assert.ok(/after 12 other bytes/.test(f2[0].encoding)); assert.equal(f2[0].request_tab_id, 'T2', 'sent from another tab, said so');
  assert.equal(w.outgoing({ tabId: 'T1', where: 'in the body', url: 'https://up.example/u', text: JSON.stringify({ d: ct.toString('base64') }), refEventId: 'R1' }).filter((f) => f.kind === 'encrypted-content').length, 0, 'a request is reported once per call');
  assert.equal(w.encryptedContent({ tabId: 'T1', content: 'an HTML document', output: Buffer.alloc(4) }).length, 0, 'output too short to look for'); }
// A short value never counts in text read backwards; the far check takes 8+ characters and says where the match starts
{ const { matchPayload: mp2 } = require('../app/secret-watch'); const analytics = 'data=' + Buffer.from(JSON.stringify({ event: 'pageview', properties: { $screen_width: 1920, $screen_height: 1080, year: 2026 } })).toString('base64');
  assert.equal(mp2('0291', { text: analytics }), null, 'a 4-digit code is not the reverse of 1920 in analytics data'); assert.equal(mp2('6202', { text: analytics }), null);
  assert.ok(mp2('Fwr.Rev3rse-Pass', { text: 'd=' + Buffer.from('Fwr.Rev3rse-Pass'.split('').reverse().join('')).toString('base64') }), 'a long value reversed before base64 is still found');
  const pad = 'x'.repeat(262144 - 3); assert.equal(mp2('4821', { text: pad.slice(0, 262144), far: (pad + ' 4821 ').slice(262144 - 1024) }), null, 'a short value is not searched past 256 KiB');
  const straddle = mp2('Fwr.Straddle@Key9', { text: (pad + 'Fwr.Str').slice(0, 262144), far: (pad + 'Fwr.Straddle@Key9').slice(262144 - 1024) }); assert.ok(straddle && /reaching past the first 256 KiB/.test(straddle.encoding), 'a value that crosses the mark says it reaches past it: ' + JSON.stringify(straddle));
  const past = mp2('Fwr.Far-Away@Key9', { text: pad.slice(0, 262144), far: (pad + 'y'.repeat(5000) + 'Fwr.Far-Away@Key9').slice(262144 - 1024) }); assert.ok(past && /, past the first 256 KiB/.test(past.encoding), 'a value well past the mark says so: ' + JSON.stringify(past)); }
// A finding's address holds neither the value nor its first characters (a match can be of the first six or more), nor a hash that was matched
{ const w = new SecretWatch(); const PW = 'Kq7mZp2xRt'; w.note('T', { label: 'Password', value: PW });
  const inPath = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://collect.evil.test/k/Kq7mZp2xR/p.gif?x=1', text: 'k=Kq7mZp2xR', refEventId: 'A1' }); assert.equal(inPath.length, 1); assert.equal(inPath[0].matched_chars, 9); assert.ok(!/Kq7mZp/i.test(JSON.stringify(inPath)), 'the path that carried nine of ten characters is withheld: ' + inPath[0].url); assert.equal(inPath[0].host, 'collect.evil.test');
  const inHost = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://kq7mzp2xr.collect.evil.test/p', text: 'k=Kq7mZp2xR', refEventId: 'A2' }); assert.equal(inHost.length, 1); assert.ok(!/kq7mzp/i.test(JSON.stringify(inHost)), 'so is a host label: ' + JSON.stringify([inHost[0].url, inHost[0].host])); assert.equal(inHost[0].host, 'evil.test');
  const b64 = Buffer.from(PW).toString('base64').replace(/=+$/, ''); const enc = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://c.example/b/' + b64.slice(0, 10) + '/x', text: 'k=' + PW, refEventId: 'A3' }); assert.ok(!enc[0].url.includes(b64.slice(0, 8)), 'and the start of an encoding of it');
  const plain = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://ok.example/login/submit', text: 'k=' + PW, refEventId: 'A4' }); assert.equal(plain[0].url, 'https://ok.example/login/submit', 'an address that holds none of it is kept');
  const sha = require('node:crypto').createHash('sha256').update(PW).digest('hex'); const hf = w.outgoing({ tabId: 'T', where: 'in the address', url: 'https://h.example/t/' + sha + '/p.gif', text: 'h=' + sha, refEventId: 'A5' }).filter((f) => f.kind === 'hash'); assert.equal(hf.length, 1); assert.ok(!JSON.stringify(hf).includes(sha.slice(0, 16)), 'a matched hash is not left in the finding\'s address: ' + hf[0].url); }
// Text typed into an ordinary field is followed into an encrypt call and its output (whole value, standing on its own, not a bare word)
{ const w = new SecretWatch(); const MAIL = 'alice.smith@example.test'; w.note('T', { label: 'Email', value: MAIL, sensitive: false, pageUrl: 'https://shop.example/account' }); w.note('T', { label: 'Name', value: 'username', sensitive: false }); w.note('T', { label: 'Nick', value: 'hello123', sensitive: false });
  const m = w.encryptedInput('T', JSON.stringify({ email: MAIL, username: 'guest', note: 'xhello123y' })); assert.deepEqual(m.map((x) => x.entry.label), ['Email'], 'the address is followed; a typed bare word that is also a name in the JSON, and a value inside another word, are not');
  const out = require('node:crypto').randomBytes(64); const f = w.encrypted({ tabId: 'T', matches: m, output: out, algorithm: 'AES-GCM', refEventId: 'C1' }); assert.equal(f.length, 1); assert.equal(f[0].kind, 'encrypted'); assert.equal(f[0].sensitive, false); assert.match(f[0].note, /an ordinary field: its value is in the journal/);
  const sent = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://collect.other.test/c', text: JSON.stringify({ d: out.toString('base64') }), refEventId: 'R1' }); assert.equal(sent.length, 1); assert.equal(sent[0].kind, 'ordinary-encrypted'); assert.equal(sent[0].same_site, false); assert.equal(sent[0].page_host, 'shop.example'); assert.equal(sent[0].encrypt_event_id, 'C1'); assert.match(sent[0].note, /an ordinary field/); assert.ok(!JSON.stringify(sent).includes('alice.smith'), 'the finding does not repeat the value');
  assert.equal(w.encryptedInput('T', 'unrelated text of some length').length, 0); }
// A run of keys that gave no input event, handed over by the page preload: keys of a sensitive field as a sensitive value, other keys as an ordinary one; findings say which and carry key_run
{ const w = new SecretWatch(); const PW = 'fwr9keyrun7noinput3pw'; const L = 'Password (keys that gave no input event)'; for (let n = 1; n <= PW.length; n++) w.note('T', { label: L, value: PW.slice(0, n), keyRun: true, pageUrl: 'https://login.example/' });
  const sent = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://collect.other.test/c', text: JSON.stringify({ p: PW }), refEventId: 'R1' }); assert.equal(sent.length, 1); assert.equal(sent[0].field_label, L); assert.equal(sent[0].key_run, true); assert.equal(sent[0].whole_value, true); assert.match(sent[0].note, /keys the recorder does not keep/); assert.ok(!/a field whose value/.test(sent[0].note)); assert.ok(!JSON.stringify(sent).includes(PW.slice(0, 5)), 'the finding does not hold the keys');
  assert.ok(w.sensitiveValues('T').includes(PW), 'the run is withheld from DOM snapshots as a typed value is'); assert.equal(w.holdsHashOf('fnv', 'no-such-hash'), false);
  const TEXT = 'fwr nofield crypt 8k3z'; const N = 'the page, outside any field (keys with no input event)'; w.note('T', { label: N, value: TEXT, sensitive: false, keyRun: true, pageUrl: 'https://login.example/' });
  const m = w.encryptedInput('T', JSON.stringify({ t: TEXT })); assert.deepEqual(m.map((x) => x.entry.label), [N]); const out = require('node:crypto').randomBytes(48); const f = w.encrypted({ tabId: 'T', matches: m, output: out, algorithm: 'AES-GCM', refEventId: 'C1' }); assert.equal(f[0].key_run, true); assert.equal(f[0].sensitive, false); assert.match(f[0].note, /the keys are in the journal/); assert.ok(!/ordinary field/.test(f[0].note));
  const s2 = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://collect.other.test/c', text: out.toString('hex'), refEventId: 'R2' }); assert.equal(s2.length, 1); assert.equal(s2[0].kind, 'ordinary-encrypted'); assert.equal(s2[0].key_run, true); assert.match(s2[0].note, /the keys are in the journal/);
  // a field's own value is worded as before, and carries no key_run
  w.note('T', { label: 'Pin', value: 'Zq8.Xw2-Lm4', pageUrl: 'https://login.example/' }); const s3 = w.outgoing({ tabId: 'T', where: 'in the body', url: 'https://collect.other.test/c', text: 'pin=Zq8.Xw2-Lm4', refEventId: 'R3' }); assert.equal(s3.length, 1); assert.equal(s3[0].key_run, undefined); assert.match(s3[0].note, /a field whose value the recorder does not keep/); }
// A code typed in boxes, sent one character per request (as the value of one name, or as the last part of the path), or as a hash; a counter, a box index or a constant beside the keys is not the code
{ const type = (code, send) => { const w = new SecretWatch(); const out = []; const chars = ['', '', '', '', '', '']; for (let i = 0; i < 6; i++) { chars[i] = code[i]; for (const f of w.noteGroup('T', { group_id: 'g1', label: 'a code in 6 boxes', chars: chars.slice(), entered: chars.map(Boolean), names: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'], pageUrl: 'https://bank.example/otp' })) out.push(f); for (const item of send(code[i], i)) for (const f of w.outgoing(Object.assign({ tabId: 'T', refEventId: 'R' + i + '-' + out.length + '-' + Math.random() }, item))) out.push(f); } return out; };
  const q = (c, i) => [{ where: 'in the address', text: '?c=' + c + '&n=' + (i + 1) + '&t=1765101600' + i, url: 'https://kl.other.test/k?c=' + c + '&n=' + (i + 1) }];
  const a = type('482913', q); assert.equal(a.length, 1, JSON.stringify(a.map((f) => f.encoding))); assert.equal(a[0].kind, 'code-boxes'); assert.equal(a[0].per_box, true); assert.equal(a[0].encoding, 'one box per request, as the value of "c"'); assert.equal(a[0].code_boxes, 6); assert.equal(a[0].same_site, false); assert.equal(a[0].request_event_ids.length, 6); assert.equal(a[0].url, 'https://kl.other.test/k'); assert.ok(!JSON.stringify(a).includes('482913')); assert.match(a[0].note, /on its own, one per request, as the value of "c"/);
  assert.equal(type('123456', q).length, 0, 'a weak code is not matched one character per request (the counter n would match it)'); assert.equal(type('444444', q).length, 0);
  assert.equal(type('482913', (c, i) => [{ where: 'in the address', text: '?box=' + i + '&v=4&len=' + (i + 1), url: 'https://kl.other.test/k?box=' + i }]).length, 0, 'an index and a constant are not the code');
  assert.equal(type('482913', (c, i) => [{ where: 'in the address', text: '?c=' + '319284'[i], url: 'https://kl.other.test/k' }]).length, 0, 'the same digits in another order are not the code');
  assert.equal(type('482913', (c, i) => [{ where: 'in the address', text: '?' + 'abcdef'[i] + '=' + c, url: 'https://kl.other.test/k' }]).length, 0, 'a different name each time is not one sender');
  assert.equal(type('482913', (c, i) => (i === 3 ? [] : [{ where: 'in the address', text: '?c=' + c, url: 'https://kl.other.test/k' }])).length, 0, 'whole codes only: five of six is nothing');
  const p = type('482913', (c) => [{ where: 'in the last part of the address path', text: c, url: 'https://kl.other.test/p/' + c + '.gif', keyOnly: true }]); assert.equal(p.length, 1); assert.equal(p[0].encoding, 'one box per request, as the last part of the address path'); assert.ok(!/[0-9]/.test(p[0].url), p[0].url);
  const j = type('482913', (c) => [{ where: 'in the body', text: JSON.stringify({ ev: 'key', k: c, ts: 1765101600 }), url: 'https://kl.other.test/log' }]); assert.equal(j.length, 1); assert.match(j[0].encoding, /as the value of "k"/);
  const hex = require('node:crypto').createHash('sha256').update('482913').digest('hex'); const h = type('482913', (c, i) => (i === 5 ? [{ where: 'in the body', text: JSON.stringify({ h: hex }), url: 'https://kl.other.test/v' }] : [])); assert.equal(h.length, 1); assert.equal(h[0].kind, 'hash'); assert.equal(h[0].code_boxes, 6); assert.equal(h[0].algorithm, 'SHA-256'); assert.match(h[0].note, /hash of the 6 characters in a code in 6 boxes/); assert.ok(!JSON.stringify(h).includes(hex.slice(0, 10))); }
// The timing rules go by when a request was sent (sentAt) and when a key was pressed (the probe's own time), not by when the recorder got to them; and one-key payloads are kept apart from the 300 most recent, so heavy traffic does not push them out
{ const realNow = Date.now; let now = 1796650000000; Date.now = () => now; try { const PW = 'Zq8.Xw2-Lm4vT'; const typeAndSend = (lagMs, withSentAt, floodPerKey) => { const w = new SecretWatch(); const out = []; const sends = [];
      for (let n = 1; n <= PW.length; n++) { now += 140; for (const f of w.note('T', { label: 'Password', value: PW.slice(0, n), at: now - 3 })) out.push(f); sends.push({ c: PW[n - 1], sent: now + 5 }); }
      now += lagMs; /* the recorder gets to the requests this much later */ sends.forEach((x, i) => { now += 30; for (let k = 0; k < floodPerKey; k++) { w.outgoing({ tabId: 'T', where: 'in the address', text: '?i=0.' + (1e15 + i * 7919 + k), url: 'https://busy.example/flood', refEventId: 'FA' + i + '-' + k, sentAt: withSentAt ? x.sent : undefined }); w.outgoing({ tabId: 'T', where: 'in the body', text: 'x'.repeat(2000), url: 'https://busy.example/flood', refEventId: 'FB' + i + '-' + k, sentAt: withSentAt ? x.sent : undefined }); }
        for (const f of w.outgoing({ tabId: 'T', where: 'in the address', text: '?c=' + encodeURIComponent(x.c) + '&t=' + x.sent, url: 'https://kl.other.test/k?c=' + encodeURIComponent(x.c), refEventId: 'K' + i, sentAt: withSentAt ? x.sent : undefined })) out.push(f); }); for (const f of w.flush()) out.push(f); return out.filter((f) => /^one character per request/.test(f.encoding || '')); };
    const late = typeAndSend(20000, true, 0); assert.ok(late.length >= 1 && Math.max(...late.map((f) => f.matched_chars)) === PW.length, 'requests the recorder got to 20 s late are timed by when they were sent: ' + JSON.stringify(late.map((f) => f.matched_chars)));
    assert.equal(typeAndSend(20000, false, 0).length, 0, 'without a time of sending the time of arrival is used, as before: 20 s late is outside the window');
    const busy = typeAndSend(8000, true, 200); assert.ok(busy.length >= 1 && Math.max(...busy.map((f) => f.matched_chars)) === PW.length, 'four hundred other payloads between two keys do not push the keys out: ' + JSON.stringify(busy.map((f) => f.matched_chars)));
    assert.ok(typeAndSend(0, true, 0).length >= 1, 'and with no lag, as before');
    // A header every request carries (Content-Type: text/plain;charset=UTF-8) is not a one-key payload, however many there are
    { const w = new SecretWatch(); const out = []; for (let n = 1; n <= PW.length; n++) { now += 800; for (const f of w.note('T', { label: 'Password', value: PW.slice(0, n), at: now - 3 })) out.push(f); for (let k = 0; k < 600; k++) w.outgoing({ tabId: 'T', where: 'in the Content-Type request header', text: 'text/plain;charset=UTF-8', url: 'https://busy.example/flood', refEventId: 'H' + n + '-' + k, sentAt: now }); for (const f of w.outgoing({ tabId: 'T', where: 'in the address', text: '?c=' + encodeURIComponent(PW[n - 1]), url: 'https://kl.other.test/k', refEventId: 'HK' + n, sentAt: now + 4 })) out.push(f); } for (const f of w.flush()) out.push(f);
      const pk = out.filter((f) => /^one character per request/.test(f.encoding || '')); assert.equal(Math.max(...pk.map((f) => f.matched_chars)), PW.length, 'the keys are found through 7,800 header payloads: ' + JSON.stringify(pk.map((f) => f.matched_chars))); assert.ok(w.recentKeys.length <= PW.length + 2, 'and those headers are not kept as one-key payloads: ' + w.recentKeys.length); }
    // a time that is not plausible (after now, or more than two minutes before) is not used
    const w = new SecretWatch(); w.note('T', { label: 'Pin', value: 'abcd1234', at: now + 60000 }); assert.equal(w.fields.get('T|Pin').at, now, 'a probe time in the future is not used'); w.outgoing({ tabId: 'T', where: 'in the body', text: 'k=1', url: 'https://a.test/', refEventId: 'X', sentAt: now - 600000 }); assert.equal(w.recent[w.recent.length - 1].at, now, 'a time of sending ten minutes back is not used');
  } finally { Date.now = realNow; } }
console.log(JSON.stringify({ ok: true, test: 'secret-watch typed text stored by a script' }));
// Two shapes key loggers send that were not read. (1) Character codes with a separator other than a comma (spaces, dashes,
// pipes, semicolons, dots, slashes, underscores). (2) A form or query string with one key per parameter, the parameters sharing one name
// (k[]=H&k[]=u...) or numbered (k0=H&k1=u...). Made-up value; nothing is sent anywhere.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Hunter2-Probe!x'; const cc = [...V].map((c) => c.charCodeAt(0));
  for (const sep of [' ', '-', '|', ';', '.', '/', '_', ', ']) { const m = matchPayload(V, { text: JSON.stringify({ d: cc.join(sep) }) }); assert.ok(m && m.matched === V.length && m.encoding === 'as character codes', 'codes joined by "' + sep + '": ' + JSON.stringify(m)); }
  assert.ok(!(matchPayload(V, { text: JSON.stringify({ d: [9].concat(cc).join(' ') }) }) || {}).matched || (matchPayload(V, { text: JSON.stringify({ d: [9].concat(cc).join(' ') }) }) || {}).matched < V.length, 'a run inside a longer list of codes does not count');
  const qs1 = [...V].map((k) => 'k%5B%5D=' + encodeURIComponent(k)).join('&'); const m1 = matchPayload(V, { text: 'https://px.example/k.gif?sid=7f3a&' + qs1 });
  assert.ok(m1 && m1.matched === V.length && /key log/.test(m1.encoding), 'one key per k[] parameter: ' + JSON.stringify(m1));
  const qs2 = [...V].map((k, i) => 'k' + i + '=' + encodeURIComponent(k)).join('&'); const m2 = matchPayload(V, { text: qs2 });
  assert.ok(m2 && m2.matched === V.length && /key log/.test(m2.encoding), 'one key per numbered parameter: ' + JSON.stringify(m2));
  const other = 'a=1&b=22&c=x&d=4&e=yy&f=6'; const m3 = matchPayload(V, { text: other }); assert.ok(!m3 || m3.matched < V.length, 'an ordinary form is not a key log');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch codes with other separators and one key per parameter' }));
// Every character's code shifted by a fixed number (String.fromCharCode(c.charCodeAt(0) + k)), as skimmers write it. The
// letter-only shifts (ROT13, Caesar) and ROT47 were read; a plain shift of every code was not. Whole values of 8 or more characters.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Hunter2-Probe!x'; const sh = (s, k) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + k)).join('');
  for (const k of [3, 1, -2, 16]) { const m = matchPayload(V, { text: JSON.stringify({ d: sh(V, k) }) }); assert.ok(m && m.matched === V.length && /every character shifted/.test(m.encoding) && m.encoding.includes(String(Math.abs(k))), 'codes shifted by ' + k + ': ' + JSON.stringify(m)); }
  const short = 'Ab3-x9'; const m2 = matchPayload(short, { text: JSON.stringify({ d: sh(short, 3) }) }); assert.ok(!m2 || m2.matched < short.length, 'a short value is not matched shifted: ' + JSON.stringify(m2));
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch every character shifted' }));
// The live matcher's pieces check, like the case model's: a page that sends the whole value typed so far after
// every key, with a fixed setting holding a lone digit (minProximity: 7), is reported as written, never "in pieces". Made-up value.
{ const sw = new SecretWatch(); let now = 5000; const realNow = Date.now; Date.now = () => now;
  try { let v = ''; const got = [];
    for (const ch of 'fwrpwd7xQ9z') { v += ch; now += 120; got.push(...sw.note('G', { label: 'Password', value: v })); now += 30; got.push(...sw.outgoing({ tabId: 'G', where: 'in the body', text: JSON.stringify({ q: v, page: 0, minProximity: 7 }), url: 'https://dsn.search.test/1/query', refEventId: 'G' + v.length })); }
    assert.ok(got.some((x) => !/pieces/.test(x.encoding)), 'the growing value is found as written: ' + JSON.stringify(got.map((x) => x.encoding)));
    assert.ok(!got.some((x) => /pieces/.test(x.encoding)), 'not in pieces: ' + JSON.stringify(got.map((x) => [x.encoding, x.matched_chars])));
  } finally { Date.now = realNow; } }
console.log(JSON.stringify({ ok: true, test: 'secret-watch a growing value is not pieces' }));
// A typed value split across several values of one request (a skimmer that sends a number in groups:
// {"p1":"4111","p2":"1111",...}). Whole values of 8 or more characters only; made-up values.
{ const { matchPayload } = require('../app/secret-watch');
  const V = 'Hunter2-Probe!x'; const m1 = matchPayload(V, { text: JSON.stringify({ a: 'Hunte', b: 'r2-Pr', c: 'obe!x' }) });
  assert.ok(m1 && m1.matched === V.length && /values of one request, joined/.test(m1.encoding), 'split over three values: ' + JSON.stringify(m1));
  const N = '4000123412341234'; const m2 = matchPayload(N, { text: 'p1=4000&p2=1234&p3=1234&p4=1234&t=1797000000' });
  assert.ok(m2 && m2.matched === N.length && /joined/.test(m2.encoding), 'a number in groups of four, as a form: ' + JSON.stringify(m2));
  const m3 = matchPayload(V, { text: JSON.stringify({ a: 'Hunter', b: '2-Pro' }) }); assert.ok(!m3 || !/joined/.test(m3.encoding), 'part of the value split is not a match: ' + JSON.stringify(m3));
  const S = '4829135'; const m4 = matchPayload(S, { text: JSON.stringify({ a: 48, b: 29, c: 135 }) }); assert.ok(!m4 || m4.matched < S.length || !/joined/.test(m4.encoding), 'a short value is not stitched from numbers: ' + JSON.stringify(m4));
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch a value split across one request' }));
// A typed value inside page HTML that a script sends (a snapshot, a replay's DOM upload): in an attribute, & " < > are written
// as character references (&amp; &quot; &lt; &#38; &#x26;), so a password holding them was not matched. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Pa&ss"wd<1x!';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const num = (s) => [...s].map((c) => (/[&"<>]/.test(c) ? '&#' + c.charCodeAt(0) + ';' : c)).join('');
  const hex = (s) => [...s].map((c) => (/[&"<>]/.test(c) ? '&#x' + c.charCodeAt(0).toString(16) + ';' : c)).join('');
  for (const [name, text] of [['named', '<form><input name="pw" value="' + esc(V) + '"></form>'], ['numeric', '<input value="' + num(V) + '">'], ['hex', '<input value="' + hex(V) + '">'], ['page HTML in JSON', JSON.stringify({ html: '<input value="' + esc(V) + '">' })]]) {
    const m = matchPayload(V, { text }); assert.ok(m && m.matched === V.length && /HTML/.test(m.encoding), name + ': ' + JSON.stringify(m)); }
  const m2 = matchPayload(V, { text: '<p>Pa&amp;ss</p>' }); assert.ok(!m2 || m2.matched < V.length, 'part of the value is not the whole');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch a value inside HTML character references' }));
// Text sent two bytes per character (UTF-16, as JavaScript holds a string: new Uint16Array of its character codes as a
// body). Its bytes read as text have a zero between characters, and in base64 decode to the same. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const { decodeBodies } = require('../app/body-decoder'); const V = 'Hunter2-Probe!x';
  const le = Buffer.from(JSON.stringify({ p: V }), 'utf16le'); const be = Buffer.from(le); be.swap16();
  for (const [name, buf] of [['little-endian', le], ['big-endian', be]]) {
    const d = decodeBodies({ base64: buf.toString('base64') }).find((x) => x.decoded && /utf-16/.test(x.format));
    assert.ok(d && String(d.decoded_text).includes(V), name + ': the body decoder reads UTF-16: ' + JSON.stringify(d && { f: d.format, t: String(d.decoded_text).slice(0, 40) }));
    const m = matchPayload(V, { text: buf.toString('latin1') }); assert.ok(m && m.matched === V.length && /UTF-16/.test(m.encoding), name + ': the bytes as text: ' + JSON.stringify(m)); }
  const mb = matchPayload(V, { text: JSON.stringify({ d: le.toString('base64') }) }); assert.ok(mb && mb.matched === V.length && /UTF-16/.test(mb.encoding), 'UTF-16 inside base64: ' + JSON.stringify(mb));
  assert.equal(decodeBodies({ base64: Buffer.from(JSON.stringify({ p: V })).toString('base64') }).filter((x) => /utf-16/.test(x.format || '')).length, 0, 'ordinary UTF-8 text is not read as UTF-16');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch text sent as UTF-16' }));
// Key logs that carry a time with each key ([key, time] or [time, key] pairs, H:120 tokens), input events that hold the
// character in data or value (InputEvent.data), keys one per line or separated by tabs, semicolons or single spaces, and character
// codes written in hex with separators or as \x and \u escapes outside JSON. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Hunter2-Probe!x'; const cs = [...V]; const codes = cs.map((c) => c.charCodeAt(0));
  const hx = (n, w = 2) => n.toString(16).padStart(w, '0'); const t0 = 1712000000000;
  const cases = [
    ['[key, time] pairs', JSON.stringify({ keys: cs.map((c, i) => [c, t0 + i * 90]) })],
    ['[time, key] pairs', JSON.stringify(cs.map((c, i) => [t0 + i * 90, c]))],
    ['key:time tokens', cs.map((c, i) => c + ':' + (80 + i)).join(',')],
    ['input events, data', JSON.stringify(cs.map((c, i) => ({ type: 'input', data: c, t: i })))],
    ['input events, value', JSON.stringify(cs.map((c, i) => ({ e: 'kd', value: c, ts: i })))],
    ['one key per line', cs.join('\n')],
    ['tab-separated keys', cs.join('\t')],
    ['semicolon-separated keys', cs.join(';')],
    ['space-separated keys', 'log=' + cs.join(' ')],
    ['hex codes with spaces', codes.map((n) => hx(n)).join(' ')],
    ['hex codes 0x, commas', codes.map((n) => '0x' + hx(n)).join(',')],
    ['\\x escapes in a form value', 'k=' + codes.map((n) => '\\x' + hx(n)).join('')],
    ['\\u escapes in a form value', 'k=' + codes.map((n) => '\\u' + hx(n, 4)).join('')],
    ['hex of UTF-16', Buffer.from(V, 'utf16le').swap16().toString('hex')],
  ];
  for (const [name, text] of cases) { const m = matchPayload(V, { text }); assert.ok(m && m.matched === V.length, name + ': ' + JSON.stringify(m) + ' in ' + JSON.stringify(text.slice(0, 80))); }
  // not made from unrelated text: a short value in a page-number list, pairs of numbers, prose with single letters
  assert.ok(!(matchPayload('1234', { text: 'pages 1 2 3 4 5 next' }) || {}).matched, 'a short value is not read from a page-number list');
  assert.ok(!(matchPayload('Hunter2-Probe!x', { text: JSON.stringify([[1, 2], [3, 4], [5, 6], [7, 8]]) }) || {}).matched, 'number pairs hold no keys');
  const prose = matchPayload('abcdefgh', { text: 'I am a b c test of d e f g h sorts' }); assert.ok(!prose || prose.matched < 8, 'spaced letters across prose are not one value: ' + JSON.stringify(prose));
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch key logs with times, input data, line and space lists, hex codes and escapes' }));
// A key log written one line per key with a time on each line, before or after the key, as a logger writes a text file:
// [12:00:01] H, 1712000000123 H, an ISO time then | H, 12:00:01.123 - H, H 120ms, and the same lines as a JSON array of strings or
// inside a longer log. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Hunter2-Probe!x'; const cs = [...V]; const t0 = 1712000000000;
  const pad = (n) => String(n).padStart(2, '0'); const iso = (i) => new Date(t0 + i * 90).toISOString();
  const cases = [
    ['[hh:mm:ss] key', cs.map((c, i) => '[12:00:' + pad(i) + '] ' + c).join('\n')],
    ['epoch ms then key', cs.map((c, i) => (t0 + i * 90) + ' ' + c).join('\n')],
    ['ISO time | key', cs.map((c, i) => iso(i) + ' | ' + c).join('\r\n')],
    ['hh:mm:ss.mmm - key', cs.map((c, i) => '12:00:' + pad(i) + '.' + (100 + i) + ' - ' + c).join('\n')],
    ['key then delay', cs.map((c, i) => c + ' ' + (80 + i) + 'ms').join('\n')],
    ['lines in a JSON array', JSON.stringify({ log: cs.map((c, i) => '[' + iso(i) + '] ' + c) })],
    ['inside a longer log', ['session start', 'page /login'].concat(cs.map((c, i) => '[12:00:' + pad(i) + '] ' + c), ['blur'], ['end']).join('\n')],
  ];
  for (const [name, text] of cases) { const m = matchPayload(V, { text }); assert.ok(m && m.matched === V.length, name + ': ' + JSON.stringify(m) + ' in ' + JSON.stringify(text.slice(0, 90))); }
  // an ordinary log is not keys: request lines, sentences, numbers
  const plain = ['[12:00:01] GET /index.html 200', '[12:00:02] GET /app.js 200', '[12:00:03] user signed in', '[12:00:04] POST /api 201', '[12:00:05] done'].join('\n');
  assert.ok(!(matchPayload('Hunter2-Probe!x', { text: plain }) || {}).matched, 'an ordinary log holds no keys');
  assert.ok(!(matchPayload('1234', { text: ['[10:00] 1', '[10:01] 2', '[10:02] 3', '[10:03] 4', '[10:04] 5'].join('\n') }) || {}).matched, 'a short value is not read from numbered lines');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch key logs with a time on each line' }));
// A key logger that logs keyCode (physical keys: letters as upper-case codes, Shift as 16, '-' as 189) and sends the codes
// separated by spaces, or one byte per key (a Uint8Array as the body, or its base64 or hex). Read as a log of physical keys, whole values
// only, compared without letter case. Random bytes and a list of ordinary numbers are not read so. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const zlib = require('zlib'); const V = 'Hunter2-Probe!x'; const KC = { '-': [189], '!': [16, 49] }; const codes = [];
  for (const c of V) { if (KC[c]) { codes.push(...KC[c]); continue; } if (/[A-Z]/.test(c)) codes.push(16, c.charCodeAt(0)); else if (/[a-z]/.test(c)) codes.push(c.toUpperCase().charCodeAt(0)); else codes.push(c.charCodeAt(0)); }
  const bytes = Buffer.from(codes);
  const cases = [['codes separated by spaces', 'k=' + codes.join(' ')], ['one byte per key, as the body', bytes.toString('latin1')], ['one byte per key, in base64', JSON.stringify({ d: bytes.toString('base64') })], ['one byte per key, in hex', 'd=' + bytes.toString('hex')]];
  for (const [name, text] of cases) { const m = matchPayload(V, { text }); assert.ok(m && m.matched === V.length && /physical keys/.test(m.encoding), name + ': ' + JSON.stringify(m)); }
  const noise = zlib.deflateRawSync(Buffer.from('a page of ordinary text, '.repeat(200))).toString('latin1'); assert.ok(!(matchPayload(V, { text: noise }) || {}).matched, 'compressed bytes are not key codes');
  assert.ok(!(matchPayload('abcdefgh', { text: 'x=120 340 560 780 900 1020' }) || {}).matched, 'ordinary numbers are not key codes');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch key codes separated by spaces or one byte per key' }));
// Base32 (RFC 4648), the alphabet of data carried in host names (DNS is case-blind, so hex and base32 are what fits in a label).
// A captured text in base32, in a body (upper case) or in the labels of a host name (lower case, split across labels), is read. Base32
// of other text, and long words without the digits 2 to 7, are not read as the value. Made-up value.
{ const { matchPayload } = require('../app/secret-watch'); const V = 'Hunter2-Probe!x';
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; const b32 = (buf) => { let bits = 0, val = 0, out = ''; for (const b of buf) { val = ((val << 8) | b) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; };
  const pad = 'note: the user typed into the login form at 12:00 and then pressed enter on the page; '; const long = pad + V + ' ' + pad;
  const labels = (s) => s.toLowerCase().match(/.{1,60}/g).join('.');
  const cases = [['base32 in a body', 'd=' + b32(Buffer.from(long))], ['base32 with padding, in JSON', JSON.stringify({ d: b32(Buffer.from(V)) + '======' })], ['base32 in the labels of a host name', 'https://' + labels(b32(Buffer.from(long))) + '.t.exfil.test/p.gif'], ['base32 of the value alone, in one label', 'https://' + b32(Buffer.from(V)).toLowerCase() + '.exfil.test/']];
  for (const [name, text] of cases) { const m = matchPayload(V, { text }); assert.ok(m && m.matched === V.length && /base32/.test(m.encoding), name + ': ' + JSON.stringify(m)); }
  assert.ok(!(matchPayload(V, { text: 'd=' + b32(Buffer.from(pad + pad)) }) || {}).matched, 'base32 of other text does not hold the value');
  assert.ok(!(matchPayload('Hunter2-Probe!x', { text: 'internationalization.characteristically.counterrevolutionaries' }) || {}).matched, 'long words are not base32');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch base32 in a body or in host labels' }));
// A key logger that packs what it captured (more than the one value) into the labels of a host name, in base32 or hex split
// across labels, and has the page request it or hint it (a DNS lookup carries the name). Found in the labels read together; where says
// "labels", the host is withheld; text that does not hold the value is not reported. Made-up values.
{ const { SecretWatch } = require('../app/secret-watch'); const PW = 'Kq7vPz2mWx';
  const B32 = 'abcdefghijklmnopqrstuvwxyz234567'; const b32 = (buf) => { let bits = 0, val = 0, out = ''; for (const b of buf) { val = ((val << 8) | b) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; };
  const captured = Buffer.from('u=analyst@corp.example&p=' + PW + '&t=1765530000'); const labels = (s) => s.match(/.{1,60}/g).join('.');
  const a = new SecretWatch(); a.note('TA', { label: 'Password', value: PW, value_hash: 'hpw', sensitive: true, pageUrl: 'https://shop.example/login' });
  const f1 = a.addressMatch({ tabId: 'TA', url: 'https://' + labels(b32(captured)) + '.k.exfil.example/p.gif', refEventId: 'L1' });
  assert.equal(f1.length, 1, JSON.stringify(f1)); assert.equal(f1[0].where, 'in the host-name labels of the address'); assert.match(f1[0].encoding, /base32/); assert.equal(f1[0].host, 'exfil.example');
  assert.ok(!JSON.stringify(f1).includes(PW) && !JSON.stringify(f1).includes(b32(captured).slice(0, 20)), 'the labels are withheld and the value is not in the finding');
  const f2 = a.addressMatch({ tabId: 'TA', url: 'https://' + labels(captured.toString('hex')) + '.k.exfil.example/', refEventId: 'L2', hint: 'dns-prefetch' });
  assert.equal(f2.length, 1, JSON.stringify(f2)); assert.equal(f2[0].where, 'in the host-name labels of a dns-prefetch hint'); assert.match(f2[0].encoding, /hex/); assert.match(f2[0].note, /labels of a host name/);
  assert.deepEqual(a.addressMatch({ tabId: 'TA', url: 'https://' + labels(b32(Buffer.from('u=analyst@corp.example&p=other-secret&t=1765530000'))) + '.k.exfil.example/', refEventId: 'L3' }), [], 'labels that do not hold the value');
}
console.log(JSON.stringify({ ok: true, test: 'secret-watch a captured text in base32 or hex across host labels' }));
