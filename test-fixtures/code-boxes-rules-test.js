'use strict';
// app/code-boxes.js and SecretWatch.noteGroup: how the code of a row of one-character boxes is looked for in what a page
// sends. Whole codes only; a short or weak code counts only under a code's name; digits that are part of something longer do not
// count; digits the tab had sent before they were typed do not count. No browser; made-up values.
const assert = require('node:assert');
const { codeIn, weakCode, strongCode, codeLikeName, nameWords, standsAlone, namedPairs } = require('../app/code-boxes');
const { SecretWatch } = require('../app/secret-watch');

// names
assert.deepEqual(nameWords('smsCode_1'), ['sms', 'code']); assert.deepEqual(nameWords('oneTimePasscode'), ['onetime', 'passcode']);
for (const n of ['otp', 'OTP', 'pin', 'code', 'verificationCode', 'verify_code', '2fa_code', 'mfaCode', 'sms-code', 'passcode', 'pin_code', 'oneTimeCode', 'otp[]', 'totp']) assert.ok(codeLikeName(n), n + ' reads like a code');
for (const n of ['zipCode', 'postal_code', 'country_code', 'status_code', 'errorCode', 'promo_code', 'coupon', 'access_token', 'csrf_token', 'session_id', 'q', 'lat', 'year', 'product_code', 'language_code', 'keyCode', 'event_code']) assert.ok(!codeLikeName(n), n + ' does not');
// weak and strong codes
for (const c of ['000000', '111111', '123456', '654321', '121212', '123123', '120000', '2026', '1999', '8888']) assert.ok(weakCode(c), c + ' is weak');
for (const c of ['482913', '7305', '90417', '31745820']) assert.ok(!weakCode(c), c + ' is not weak');
assert.ok(strongCode('482913') && strongCode('A1B2C3') && !strongCode('7305') && !strongCode('123456') && !strongCode('ABCDEF'));
// a run of its own
for (const t of ['c=482913&t=1', '{"n":482913}', 'x 482913 y', '"482913"', 'id=ab-482913-cd']) assert.ok(standsAlone(t, '482913'), t);
for (const t of ['{"lat":51.482913}', '2026-12-07T10:00:00.482913Z', '1482913', '4829130', 'v=1.482913.2', '#482913', '0x482913', 'a482913', '482913_x', '10:482913:22', '%482913']) assert.ok(!standsAlone(t, '482913'), t + ' holds the digits as part of something else');
// named values
assert.deepEqual(namedPairs('{"a":{"otp":482913,"l":["x","y"]}}'), [['otp', '482913'], ['l', 'x'], ['l', 'y']]);
assert.deepEqual(namedPairs('https://h.example/p?otp=48%2029&x=1#f'), [['otp', '48 29'], ['x', '1']]);

const g6 = { code: '482913', chars: '482913'.split(''), names: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'] };
assert.match(codeIn('{"user":"a","otp":"482913"}', g6), /as the value of "otp"/);
assert.match(codeIn('d1=482913', g6), /named after one of the boxes/);
assert.match(codeIn('d1=4&d2=8&d3=2&d4=9&d5=1&d6=3&x=1', g6), /one value per box/);
assert.equal(codeIn('d1=4&d2=8&d3=2&d4=9&d5=1&d6=4', g6), null, 'one box different: not the code');
assert.match(codeIn('zip=482913', g6), /as written/); assert.equal(codeIn('{"lat":51.482913}', g6), null);
assert.match(codeIn('d=' + Buffer.from('482913').toString('base64'), g6), /base64/); assert.match(codeIn('h=' + Buffer.from('482913').toString('hex'), g6), /hex/);
// a 4-digit code and a weak 6-digit code: only under a code's name or a box's name
const g4 = { code: '7305', chars: '7305'.split(''), names: ['', '', '', ''] };
assert.equal(codeIn('{"w":7305,"t":"x 7305 y"}', g4), null); assert.match(codeIn('{"pin":"7305"}', g4), /as the value of "pin"/); assert.equal(codeIn('{"status_code":7305}', g4), null);
const gw = { code: '123456', chars: '123456'.split(''), names: [] }; assert.equal(codeIn('order=123456&ref=123456', gw), null); assert.match(codeIn('otp=123456', gw), /"otp"/);
assert.equal(codeIn('otp=1234567', gw), null, 'whole value only');

// SecretWatch: the probe as boxes fill, and requests before and after
const fill = (w, tab, code, opts = {}) => { let f = []; const chars = code.split(''); for (let k = 1; k <= chars.length; k++) f = f.concat(w.noteGroup(tab, { group_id: opts.id || 'G1', label: `a code in ${chars.length} boxes`, chars: chars.map((c, i) => (i < k ? c : '')), entered: chars.map((c, i) => i < k && !(opts.byPage || []).includes(i)), names: opts.names || [], pageUrl: opts.page || 'https://bank.example/verify' })); return f; };
const out = (w, tab, url, text, at) => w.outgoing({ tabId: tab, where: 'in the body', url, text, refEventId: 'R' + Math.random(), at });
{ const w = new SecretWatch(); assert.deepEqual(fill(w, 'T', '48291'.padEnd(5)), [], 'filling gives nothing by itself');
  const w1 = new SecretWatch(); fill(w1, 'T', '482913'); const f = out(w1, 'T', 'https://collect.other.test/v/482913/x?c=482913', '{"otp":"482913"}');
  assert.equal(f.length, 1); assert.equal(f[0].kind, 'code-boxes'); assert.equal(f[0].code_boxes, 6); assert.equal(f[0].boxes_entered_by_input, 6); assert.equal(f[0].same_site, false); assert.equal(f[0].page_host, 'bank.example'); assert.equal(f[0].whole_value, true);
  assert.equal(f[0].url, 'https://collect.other.test/v/[withheld]/x', 'the finding’s address keeps no query and no path part with a digit'); assert.ok(!JSON.stringify(f).includes('482913'), 'the finding does not hold the code');
  assert.equal(out(w1, 'T', 'https://collect.other.test/v', '{"otp":"482913"}').length, 1, 'another request is another finding'); assert.equal(out(w1, 'T', 'https://m.example/t', '{"lat":51.482913,"w":1920}').length, 0);
  assert.equal(out(w1, 'T2', 'https://collect.other.test/z', 'code=482913')[0].request_tab_id, 'T2', 'sent from another tab, said so');
  assert.deepEqual(w1.sensitiveValues('T'), ['482913'], 'the code is among the values kept out of DOM snapshots'); w1.clear(); assert.deepEqual(w1.sensitiveValues('T'), []); }
// the request first, the last box a moment later (the probe arrives after the request)
{ const w = new SecretWatch(); const chars = '482913'.split(''); for (let k = 1; k <= 5; k++) w.noteGroup('T', { group_id: 'G', chars: chars.map((c, i) => (i < k ? c : '')), entered: chars.map((c, i) => i < k) });
  assert.equal(out(w, 'T', 'https://h.example/a', 'otp=482913').length, 0, 'not known yet'); const late = w.noteGroup('T', { group_id: 'G', chars, entered: chars.map(() => true) }); assert.equal(late.length, 1, 'found when the last box is read'); }
// a page that spreads a pasted code over the boxes: one input event, the rest set by its script
{ const w = new SecretWatch(); fill(w, 'T', '482913', { byPage: [1, 2, 3, 4, 5] }); const f = out(w, 'T', 'https://bank.example/verify', 'otp=482913'); assert.equal(f[0].boxes_entered_by_input, 1); assert.match(f[0].note, /1 of the 6 boxes got their character by an input event from the keyboard or a paste; the page's script set the others/); assert.equal(f[0].same_site, true); }
// the same digits sent from the tab before the first box held anything: a later request with them is not reported
{ const w = new SecretWatch(); out(w, 'T', 'https://bank.example/s', '{"session":771204}', Date.now() - 4000); fill(w, 'T', '771204'); assert.equal(out(w, 'T', 'https://bank.example/s', '{"session":771204,"otp":"771204"}').length, 0, 'digits already sent before they were typed'); }
// boxes emptied and filled again with another code
{ const w = new SecretWatch(); fill(w, 'T', '482913'); w.noteGroup('T', { group_id: 'G1', chars: ['', '', '', '', '', ''], entered: [] }); fill(w, 'T', '905172'); assert.equal(out(w, 'T', 'https://h.example/a', 'otp=482913').length, 0, 'the first code is no longer held'); assert.equal(out(w, 'T', 'https://h.example/a', 'otp=905172').length, 1); }
// The characters of keys clicked on an on-screen keypad, as they grow, are held the same way
{ const w = new SecretWatch(); const seq = []; const press = (c) => { seq.push(c); return w.noteGroup('T', { kind: 'keypad', group_id: 'K1', label: 'keys clicked on an on-screen keypad', chars: seq.slice(), entered: seq.map(() => true), names: [], pageUrl: 'https://bank.example/login' }); };
  press('4'); press('8'); press('2'); assert.equal(out(w, 'T', 'https://h.example/a', 'pin=482').length, 0, 'three keys are not a code yet'); press('9');
  const four = out(w, 'T', 'https://bank.example/check', 'pin=4829'); assert.equal(four.length, 1, 'four keys under a code name'); assert.equal(four[0].keypad_keys, 4); assert.equal(four[0].code_boxes, undefined); assert.match(four[0].note, /keys clicked on an on-screen keypad, in the order clicked/); assert.match(four[0].encoding, /the characters joined, as the value of "pin"/);
  press('1'); press('3'); assert.equal(out(w, 'T', 'https://evil.other.test/c?v=482913', 'x=1').length, 0, 'only the body was given here'); const six = out(w, 'T', 'https://evil.other.test/c', 'v=482913'); assert.equal(six.length, 1); assert.equal(six[0].same_site, false); assert.ok(!JSON.stringify(six).includes('482913'));
  w.noteGroup('T', { kind: 'keypad', group_id: 'K1', chars: [], entered: [], names: [] }); assert.equal(out(w, 'T', 'https://evil.other.test/c', 'v=482913').length, 0, 'cleared: no longer held'); }
console.log(JSON.stringify({ ok: true, test: 'code boxes: matching rules and the live watcher' }));
