'use strict';
// Clipboard text a page reads is matched in memory against what leaves; findings never carry the text.
const assert = require('node:assert');
const crypto = require('node:crypto');
const { ClipboardWatch } = require('../app/clipboard-watch');
const clip = 'bc1qfwrtest9x8k2m4n6p0q7r5s3t1u';
const sha = crypto.createHash('sha256').update(clip).digest('hex');
const cw = new ClipboardWatch();
assert.deepEqual(cw.note('T1', { text: 'short', pageUrl: 'https://wallet.example/' }), [], 'short text is not watched');
// a payload sent before the read is reported (the request can be journaled before the read): kept 15 s
assert.deepEqual(cw.outgoing({ tabId: 'T1', where: 'in the body', text: JSON.stringify({ c: clip }), url: 'https://collect.test/c?x=1', refEventId: 'R0' }), []);
const early = cw.note('T1', { text: clip, pageUrl: 'https://wallet.example/' });
assert.equal(early.length, 1, 'a payload seen just before the read is matched'); assert.equal(early[0].ref_event_id, 'R0');
cw.linkEvent('T1', sha, 'E5');
const f = cw.outgoing({ tabId: 'T1', where: 'in the address', text: '?d=' + Buffer.from(clip).toString('base64'), url: 'https://collect.test/b?d=x', refEventId: 'R1' });
assert.equal(f.length, 1, JSON.stringify(f)); assert.equal(f[0].read_event_id, 'E5'); assert.equal(f[0].encoding, 'base64'); assert.equal(f[0].other_site, true); assert.equal(f[0].url, 'https://collect.test/b'); assert.equal(f[0].value_sha256, sha.slice(0, 16));
assert.ok(!JSON.stringify(f.concat(early)).includes(clip), 'findings do not hold the text');
assert.deepEqual(cw.outgoing({ tabId: 'T1', where: 'in the address', text: '?d=' + Buffer.from(clip).toString('base64'), url: 'https://collect.test/b?d=x', refEventId: 'R1' }), [], 'one report per request');
assert.equal(cw.outgoing({ tabId: 'T1', where: 'in the body', text: 'addr=' + encodeURIComponent(clip), url: 'https://wallet.example/save', refEventId: 'R2' })[0].other_site, false, 'its own site counts, marked as such');
assert.deepEqual(cw.outgoing({ tabId: 'T2', where: 'in the body', text: clip, url: 'https://collect.test/c', refEventId: 'R3' }), [], 'another tab did not read it');
assert.deepEqual(cw.outgoing({ tabId: 'T1', where: 'in the body', text: clip.slice(0, 20), url: 'https://collect.test/c', refEventId: 'R4' }), [], 'a short part of the text does not count');
// long text: 64 leading characters are enough
const long = 'Meeting notes: '.padEnd(300, 'lorem ipsum dolor sit amet 0123456789 ');
cw.note('T1', { text: long, pageUrl: 'https://notes.example/' });
assert.equal(cw.outgoing({ tabId: 'T1', where: 'in the body', text: long.slice(0, 80), url: 'https://x.test/u', refEventId: 'R5' }).length, 1, '80 leading characters of a long text');
assert.deepEqual(cw.outgoing({ tabId: 'T1', where: 'in the body', text: long.slice(0, 40), url: 'https://x.test/u', refEventId: 'R6' }), [], '40 characters of a long text do not count');
// forms a page writes the text in: JSON-escaped (multi-line), trimmed, in the address path
{ const w = new ClipboardWatch(); const multi = 'line one 12345\nline "two" 678'; w.note('T9', { text: multi, pageUrl: 'https://a.example/' }); const j = w.outgoing({ tabId: 'T9', where: 'in the body', text: JSON.stringify({ t: multi }), url: 'https://c.test/x', refEventId: 'J1' }); assert.ok(j.length === 1 && j[0].whole_value && /JSON-escaped/.test(j[0].encoding), JSON.stringify(j));
  w.note('T9', { text: '  padded-secret-77\n', pageUrl: 'https://a.example/' }); const t = w.outgoing({ tabId: 'T9', where: 'in the body', text: 'v=padded-secret-77&x=1', url: 'https://c.test/y', refEventId: 'J2' }); assert.ok(t.length === 1 && /trimmed/.test(t[0].encoding), JSON.stringify(t));
  w.note('T9', { text: 'PathToken9x8y7z', pageUrl: 'https://a.example/' }); assert.equal(w.outgoing({ tabId: 'T9', where: 'in the address', text: 'https://c.test/u/PathToken9x8y7z/p', url: 'https://c.test/u/PathToken9x8y7z/p', refEventId: 'J3' }).length, 1, 'in the path'); }
// a large numeric body must not stall the main process (character-code form checked cheaply first)
{ const w = new ClipboardWatch(); for (let k = 0; k < 20; k++) w.note('T8', { text: 'clipboard text number ' + k + ' '.repeat(10) + 'x'.repeat(200), pageUrl: 'https://a.example/' }); const body = Array.from({ length: 40000 }, (_, i) => String(100 + (i % 23))).join(','); // CPU time of this process, not wall-clock time: other processes on the machine stretch wall-clock time (one full-suite run
  // measured 1,052 ms of wall-clock time for work that takes about 100 ms of CPU), which says nothing about this code
  const t0 = Date.now(), c0 = process.cpuUsage(); w.outgoing({ tabId: 'T8', where: 'in the body', text: body, url: 'https://c.test/n', refEventId: 'N1' }); const c = process.cpuUsage(c0), cpuMs = (c.user + c.system) / 1000;
  assert.ok(cpuMs < 400, 'numeric body took ' + Math.round(cpuMs) + ' ms of CPU time (' + (Date.now() - t0) + ' ms wall-clock)'); }
console.log(JSON.stringify({ ok: true, test: 'clipboard-watch' }));
// F40: what the clipboard bar counts, on the whole text
{ const { clipStats } = require('../app/clipboard-watch');
  const s = clipStats('powershell -c iex(irm x)' + ' '.repeat(40) + '# robot​‮\nline2        x y\u{E0041}\n');
  assert.deepEqual(s, { lines: 2, invisible: 4, long_space_runs: 2 }, JSON.stringify(s)); assert.deepEqual(clipStats('one line'), { lines: 1, invisible: 0, long_space_runs: 0 }); }
console.log(JSON.stringify({ ok: true, test: 'clipboard-watch clip stats' }));
// Which clipboard writes of a tab belong to one copy. A page's copy handler gave three writes within two milliseconds: a
// copied selection of one invisible character (how the page started the copy), the command as text/plain, and the command in markup
// as text/html. The window listed three texts. linkClipWrite says, for each write as it arrives, which earlier one it is another
// flavour of, and which earlier ones are now part of it.
{ const { linkClipWrite } = require('../app/clipboard-watch'); const st = {}; const T = 1000000;
  const a = linkClipWrite(st, { hash: 'sel', event_id: 'E1', method: 'document.execCommand("copy") selection', format: '', length: 1 }, T); assert.deepStrictEqual(a, { flavour_of: null, also: null, absorbs: [] }, JSON.stringify(a));
  const b = linkClipWrite(st, { hash: 'plain', event_id: 'E2', method: 'copy-event clipboardData.setData', format: 'text/plain', length: 54 }, T + 1); assert.deepStrictEqual(b, { flavour_of: null, also: null, absorbs: ['sel'] }, 'the selection that began the copy is part of the plain text that follows it: ' + JSON.stringify(b));
  const c = linkClipWrite(st, { hash: 'html', event_id: 'E3', method: 'copy-event clipboardData.setData', format: 'text/html', length: 91 }, T + 2); assert.deepStrictEqual(c, { flavour_of: { hash: 'plain', event_id: 'E2' }, also: null, absorbs: [] }, 'the HTML flavour is a flavour of the plain text: ' + JSON.stringify(c));
  const st2 = {}; linkClipWrite(st2, { hash: 'html', event_id: 'H1', method: 'copy-event clipboardData.setData', format: 'text/html', length: 91 }, T);
  const d = linkClipWrite(st2, { hash: 'plain', event_id: 'P1', method: 'copy-event clipboardData.setData', format: 'text/plain', length: 54 }, T + 3); assert.deepStrictEqual(d, { flavour_of: null, also: { format: 'text/html', length: 91, event_id: 'H1' }, absorbs: ['html'] }, 'when the HTML flavour came first: ' + JSON.stringify(d));
  const st3 = {}; linkClipWrite(st3, { hash: 'sel', event_id: 'S1', method: 'document.execCommand("copy") selection', format: '', length: 12 }, T);
  const e = linkClipWrite(st3, { hash: 'plain', event_id: 'P2', method: 'navigator.clipboard.writeText', format: '', length: 30 }, T + 5000); assert.deepStrictEqual(e, { flavour_of: null, also: null, absorbs: [] }, 'a copied selection and a write five seconds later are two copies: ' + JSON.stringify(e)); }
console.log(JSON.stringify({ ok: true, test: 'clipboard-watch which writes belong to one copy' }));
