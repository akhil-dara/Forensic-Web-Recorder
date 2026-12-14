'use strict';
// Text shown on a page, sent somewhere (app/page-text-watch.js): the visible text of a DOM snapshot is matched, in memory, against
// outgoing payloads. Plain, base64, URL-encoded and partial copies are found; a payload sent before the snapshot is matched when the
// snapshot arrives (and says so); short copies, unrelated text and random data are not; script and style text is not page text; no
// finding holds the text. The model turns findings into a Data flows group and an observation. Pure logic.
const assert = require('node:assert'); const crypto = require('node:crypto');
const { PageTextWatch, visibleTextOf } = require('../app/page-text-watch');
const M = require('../lib/case-model');
const PARA = 'Account summary for the holder. Available balance 4,210.55 EUR. Recent transactions: Grocery store 54.20, Rent 1,250.00, Transfer to J. Doe 300.00. Your card ending 4421 is active. ';
const HTML = '<!doctype html><html><head><title>Bank</title><style>.secret-style-rule{color:red}</style><script>var scriptOnlyText = "' + 'never shown to a visitor '.repeat(20) + '";</script></head><body><h1>Online banking</h1><p>' + PARA.repeat(5) + '</p><p>Contact &amp; help: 0800 123 456 &ndash; open daily.</p></body></html>';
const page = visibleTextOf(HTML);
assert.ok(page.startsWith('Online banking Account summary'), 'visible text starts at the body: ' + page.slice(0, 40));
assert.ok(!/scriptOnlyText|secret-style-rule|never shown/.test(page), 'script and style text is not page text');
assert.ok(page.includes('Contact & help'), 'entities are decoded');

const w = new PageTextWatch(); const P = (text, url, ref) => ({ tabId: 'TAB-1', where: 'in the body', text, url: url || 'https://collect.other.test/p', refEventId: ref || 'E-1' });
// before any snapshot nothing is known; the payload is kept briefly and matched when the snapshot arrives
assert.deepEqual(w.outgoing(P(JSON.stringify({ t: page }), null, 'E-early')), []);
const retro = w.noteSnapshot({ tabId: 'TAB-1', html: HTML, reason: 'load', artifactId: 'ART-1', pageUrl: 'https://bank.example.com/account' });
assert.equal(retro.length, 1, 'the earlier payload is matched when the snapshot arrives'); assert.equal(retro[0].snapshot_after_request, true); assert.equal(retro[0].ref_event_id, 'E-early'); assert.equal(retro[0].other_site, true); assert.match(retro[0].note, /taken after the request was sent/);

const cases = {
  plain: [page, true], base64: [JSON.stringify({ d: Buffer.from(page).toString('base64') }), true], urlencoded: ['text=' + encodeURIComponent(page), true],
  partial: [JSON.stringify({ t: page.slice(100, 520) }), true], short: [JSON.stringify({ t: page.slice(0, 120) }), false],
  unrelated: [JSON.stringify({ t: 'lorem ipsum dolor sit amet '.repeat(80) }), false], scriptText: ['never shown to a visitor '.repeat(20), false],
};
for (const [k, [text, want]] of Object.entries(cases)) { const f = w.outgoing(P(text, 'https://collect.other.test/' + k, 'E-' + k)); assert.equal(f.length > 0, want, k + ': ' + JSON.stringify(f.map((x) => [x.encoding, x.approx_chars]))); }
let fp = 0; for (let i = 0; i < 300; i++) if (w.outgoing(P(crypto.randomBytes(1500).toString(i % 2 ? 'base64' : 'hex'), 'https://r.test/x')).length) fp += 1; assert.equal(fp, 0, 'random payloads never match');
const same = w.outgoing(P(page, 'https://api.example.com/save', 'E-same')); assert.equal(same[0].other_site, false, 'a sibling host of the page is the same site');
const all = [].concat(retro, same, w.outgoing(P(page, 'https://collect.other.test/again', 'E-again')));
for (const f of all) { const s = JSON.stringify(f); assert.ok(!/Available balance|Grocery|J[.] Doe/.test(s), 'no finding holds the page text'); }

// the model: a Data flows group per tab and host, and an observation (notable for another site)
const ev = [{ type: 'case-started', event_id: 'E0', ts_utc: '2026-11-29T10:00:00.000Z' }, { type: 'network-request', event_id: 'E1', ts_utc: '2026-11-29T10:00:01.000Z', tab_id: 'TAB-1', url: 'https://collect.other.test/p', method: 'POST', post_data: '(body)' }];
retro[0].ref_event_id = 'E1'; ev.push(Object.assign({ type: 'page-text-sent', event_id: 'E2', ts_utc: '2026-11-29T10:00:02.000Z' }, retro[0]));
const model = M.buildCaseModel({ manifest: { case_id: 'CASE-PT' }, events: ev, artifacts: [] });
const cc = M.deriveCaptureChannels(model, ev); assert.equal(cc.page_text_sent.length, 1); assert.equal(cc.page_text_sent[0].host, 'collect.other.test'); assert.deepEqual(cc.page_text_sent[0].event_indexes, [1, 2], 'the group cites the request and the finding');
const obs = M.deriveObservations(model, ev).filter((o) => o.id === 'page-text-sent'); assert.equal(obs.length, 1); assert.equal(obs[0].weight, 'notable'); assert.match(obs[0].title, /Text shown on bank[.]example[.]com was sent to collect[.]other[.]test, a different site/);
// an image named in the page's HTML whose file name is page text (shops name product images after the title shown beside them):
// not reported when Chromium says the HTML parser loaded it; reported when a script did, or when the HTML does not name it.
// A match in an address withholds the path in the finding (the request event keeps the address as sent).
{ const img = 'https://cdn.shop.test/im/' + encodeURIComponent(page.slice(0, 400)).split('%20').join('+') + '.jpg';
  const html2 = HTML.replace('<h1>', '<img alt="" src="' + img + '"><h1>');
  const w2 = new PageTextWatch(); w2.noteSnapshot({ tabId: 'T2', html: html2, reason: 'load', pageUrl: 'https://bank.example.com/account' });
  const P2 = (initiator) => ({ tabId: 'T2', where: 'in the address', text: img, url: img, refEventId: 'I', initiator });
  assert.deepEqual(w2.outgoing(P2({ type: 'parser', url: 'https://bank.example.com/account' })), [], 'parser-loaded address named in the markup');
  const byScript = w2.outgoing(P2({ type: 'script' })); assert.equal(byScript.length, 1, 'the same address loaded by a script is reported');
  assert.equal(byScript[0].url, 'https://cdn.shop.test/[path withheld: it holds the matched text]'); assert.ok(!/Available|Grocery/.test(JSON.stringify(byScript[0])), 'the finding holds no page text');
  const w3 = new PageTextWatch(); w3.noteSnapshot({ tabId: 'T3', html: HTML, reason: 'load', pageUrl: 'https://bank.example.com/account' });
  assert.equal(w3.outgoing({ tabId: 'T3', where: 'in the address', text: img, url: img, refEventId: 'J', initiator: { type: 'parser' } }).length, 1, 'a parser-loaded address the HTML does not name is reported'); }
// The page's markup (a fragment, a piece of a snapshot) found in a payload: kind 'markup'; text broken up by tags does not match the visible-text windows
{ const { markupOf, MIN_MARKUP_WINDOWS } = require('../app/page-text-watch');
  const rows = [1, 2, 3, 4, 5, 6].map((n) => '<div class="form-row field-' + n + '"><label for="f' + n + '" class="lbl">Field ' + n + '</label><input id="f' + n + '" name="f' + n + '" type="text" class="form-control input-lg" data-step="' + n + '"></div>').join('');
  const BODY = '<main id="main"><h1 class="title">Confirm</h1><form id="pay" method="post" action="/confirm">' + rows + '<button type="submit" class="btn btn-primary">Continue</button></form></main>';
  const DOC = '<!doctype html><html lang="en"><head><title>Bank</title><style>.lbl{display:block;color:#123456;margin:0 0 4px 0;font-weight:600}</style></head><body class="page">' + BODY + '<script>var state = { secretScriptText: "' + 'x'.repeat(400) + '" };</script></body></html>';
  assert.ok(!markupOf(DOC).includes('secretScriptText') && !markupOf(DOC).includes('font-weight') && markupOf(DOC).includes('<script></script>'), 'script and style contents are left out of the markup');
  const w = new PageTextWatch(); assert.deepEqual(w.noteSnapshot({ tabId: 'M', html: DOC, reason: 'load', artifactId: 'A1', pageUrl: 'https://bank.example.com/confirm' }), []);
  const send = (text, where, url) => w.outgoing({ tabId: 'M', where: where || 'in the body', text, url: url || 'https://collect.other.test/s', refEventId: 'R' + Math.random() });
  const a = send(JSON.stringify({ html: BODY })); assert.equal(a.length, 1); assert.equal(a[0].kind, 'markup'); assert.equal(a[0].other_site, true); assert.ok(a[0].matched_windows >= MIN_MARKUP_WINDOWS); assert.match(a[0].encoding, /JSON string/); assert.equal(a[0].snapshot_artifact_id, 'A1'); assert.ok(!JSON.stringify(a).includes('form-control'), 'the finding holds no markup');
  assert.equal(send(BODY.slice(300, 900))[0].kind, 'markup', 'a piece cut anywhere, with no outer tag');
  assert.equal(send('d=' + Buffer.from(BODY.slice(100, 800)).toString('base64'))[0].kind, 'markup', 'base64');
  assert.equal(send('part=' + encodeURIComponent(BODY.slice(100, 800)))[0].kind, 'markup', 'URL-encoded');
  assert.equal(send(BODY.slice(0, 400), 'in the body', 'https://bank.example.com/api/save')[0].other_site, false, 'to the page\'s own site');
  assert.deepEqual(send(BODY.slice(0, 150)), [], 'a short run of markup is not reported');
  assert.deepEqual(send(JSON.stringify({ items: [1, 2, 3, 4, 5, 6].map((n) => ({ id: 'f' + n, label: 'Field ' + n, type: 'text', cls: 'form-control input-lg', step: n })) })), [], 'the same names as data, with no tags, are not markup');
  assert.deepEqual(send('<table role="presentation">' + [1, 2, 3, 4, 5, 6, 7, 8].map((n) => '<tr><td style="padding:8px"><p style="margin:0">Template line ' + n + '</p></td></tr>').join('') + '</table>'), [], 'markup that is not this page\'s');
  assert.deepEqual(send('var state = { secretScriptText: "' + 'x'.repeat(400) + '" };'), [], 'the page\'s inline script alone is not markup');
  // a payload sent before the snapshot is matched when the snapshot arrives, once
  const w2 = new PageTextWatch(); assert.deepEqual(w2.outgoing({ tabId: 'N', where: 'in the body', text: BODY, url: 'https://collect.other.test/s', refEventId: 'E1' }), []); const late = w2.noteSnapshot({ tabId: 'N', html: DOC, reason: 'finish', pageUrl: 'https://bank.example.com/confirm' }); assert.equal(late.length, 1); assert.equal(late[0].kind, 'markup'); assert.equal(late[0].snapshot_after_request, true); assert.equal(late[0].ref_event_id, 'E1'); assert.deepEqual(w2.noteSnapshot({ tabId: 'N', html: DOC, reason: 'finish', pageUrl: 'https://bank.example.com/confirm' }), [], 'not reported again by a second snapshot'); }
// The last three different snapshots of a tab are kept; what is sent of an earlier state of the page is matched against the snapshot that held it
{ const mk = (name) => '<main id="main"><h1 class="title">' + name + '</h1><form id="' + name + '" method="post" action="/' + name + '">' + [1, 2, 3, 4, 5, 6].map((n) => '<div class="' + name + '-row field-' + n + '"><label for="' + name + n + '" class="lbl">Field ' + n + '</label><input id="' + name + n + '" name="' + name + n + '" type="text" class="' + name + '-control"></div>').join('') + '</form></main>'; const doc = (name) => '<!doctype html><html><head><title>t</title></head><body>' + mk(name) + '</body></html>';
  const w = new PageTextWatch(); const snap = (name, id) => w.noteSnapshot({ tabId: 'S', html: doc(name), reason: 'in-page-navigation', artifactId: id, pageUrl: 'https://app.example/' + name }); const send = (name) => w.outgoing({ tabId: 'S', where: 'in the body', text: JSON.stringify({ html: mk(name) }), url: 'https://collect.other.test/s', refEventId: 'R' + name + Math.random() });
  snap('step1', 'A1'); snap('step2', 'A2'); snap('step3', 'A3');
  const f1 = send('step1'); assert.equal(f1.length, 1); assert.equal(f1[0].kind, 'markup'); assert.equal(f1[0].snapshot_artifact_id, 'A1', 'matched against the snapshot that held that step, two snapshots back'); assert.equal(f1[0].snapshot_after_request, undefined);
  assert.equal(send('step3')[0].snapshot_artifact_id, 'A3');
  snap('step4', 'A4'); assert.deepEqual(send('step1'), [], 'a fourth snapshot pushes the oldest out'); assert.equal(send('step2')[0].snapshot_artifact_id, 'A2');
  snap('step4', 'A5'); snap('step4', 'A6'); assert.equal(send('step2').length, 1, 'the same page snapshotted again takes no further place'); assert.equal(send('step4')[0].snapshot_artifact_id, 'A6', 'and is known by its newest snapshot');
  // a payload sent before a snapshot is matched against that new snapshot only, and said to be
  const w2 = new PageTextWatch(); w2.noteSnapshot({ tabId: 'S', html: doc('first'), reason: 'load', artifactId: 'B1', pageUrl: 'https://app.example/' }); assert.deepEqual(w2.outgoing({ tabId: 'S', where: 'in the body', text: mk('later'), url: 'https://collect.other.test/s', refEventId: 'E9' }), []); const late = w2.noteSnapshot({ tabId: 'S', html: doc('later'), reason: 'in-page-navigation', artifactId: 'B2', pageUrl: 'https://app.example/later' }); assert.equal(late.length, 1); assert.equal(late[0].snapshot_artifact_id, 'B2'); assert.equal(late[0].snapshot_after_request, true); }
console.log(JSON.stringify({ ok: true, test: 'page text sent', findings: all.length }));
// Page text sent as separate pieces. A script can send what a page shows as a list of its runs of text (the headlines of a
// news page as a JSON array, as api.panxo.ai got them on independent.co.uk; the page's text as Markdown with its links between the
// runs, as a chat service got it on newrelic.com): each run is shorter than the 160 characters in one run the rule above needs, or
// is cut off from the next by quotes, link addresses or line breaks, so nothing was reported. Six runs of the page's text or more,
// each known by its first 28 characters at the start of a word, 240 characters in all, are now a finding (in_pieces).
{ const heads = []; for (let i = 0; i < 40; i++) heads.push('Headline number ' + i + ' about a made-up event in a town ' + 'abcdefghijklmnopqrstuvwxyz'.slice(i % 20, i % 20 + 6));
  const html = '<!doctype html><html><head><title>The Daily Example | Latest news and features from here and there</title><meta name="description" content="Latest news, comment and features from The Daily Example of the day"></head><body><nav><a href="/">Home</a><a href="/news">News</a></nav><main>'
    + heads.map((h, i) => '<article><h2><a href="/story/' + i + '">' + h.replace('&', '&amp;') + '</a></h2><p>By <b>A. Writer</b> on a day</p></article>').join('') + '<p>Short line</p></main><script>var notShown = "Script text that no visitor sees, long enough to be a run of text";</script></body></html>';
  const pw = new PageTextWatch(); pw.noteSnapshot({ tabId: 'N', html, reason: 'load', artifactId: 'N1', pageUrl: 'https://news.example/' });
  const send = (text, where, url) => pw.outgoing({ tabId: 'N', where: where || 'in the body', text, url: url || 'https://api.collect.other.test/p/init', refEventId: 'E-7' });
  // 1. eight headlines as a JSON array, with other fields around them
  const a = send(JSON.stringify({ uid: '1c3ad5ae-555c-4988-a8dd-f87047a72481', h: 'news.example', cs: { t: 'The Daily Example', h: heads.slice(3, 11) }, sw: 1536 }));
  assert.equal(a.length, 1, 'eight headlines in a JSON array are a finding'); assert.equal(a[0].in_pieces, true); assert.equal(a[0].matched_pieces, 8); assert.equal(a[0].approx_chars, heads.slice(3, 11).join('').length); assert.equal(a[0].matched_windows, undefined); assert.equal(a[0].other_site, true); assert.equal(a[0].host, 'api.collect.other.test'); assert.equal(a[0].encoding, 'as written'); assert.equal(a[0].ref_event_id, 'E-7');
  assert.match(a[0].note, /^8 separate runs of the text shown on the page, about \d+ characters in all/); assert.ok(!JSON.stringify(a[0]).includes('Headline number'), 'the finding does not hold the text');
  // 2. the page's text as Markdown with its links, line breaks written as \n inside a JSON string
  const md = heads.slice(20, 30).map((h, i) => '[' + h + '](https://news.example/story/' + (20 + i) + ')').join('\\n\\n          ');
  const b = send('{"session":"6a01bcd3","pagetextwithlinks":"[Home](https://news.example/)\\n\\n' + md + '"}', 'in the body', 'https://interaction.chat.other.test/page-context');
  assert.ok(b.length === 1 && b[0].in_pieces === true && b[0].matched_pieces === 10, 'text as Markdown with links between the runs: ' + JSON.stringify(b.map((x) => [x.in_pieces, x.matched_pieces, x.encoding])));
  // 3. URL-encoded, in an address
  const c = send('https://px.other.test/i?' + heads.slice(30, 37).map((h, i) => 'pr' + i + 'nm=' + encodeURIComponent(h)).join('&'), 'in the address', 'https://px.other.test/i?x=1');
  assert.ok(c.length === 1 && c[0].in_pieces === true && c[0].matched_pieces === 7 && c[0].encoding === 'URL-encoded' && /path withheld/.test(c[0].url), 'URL-encoded in an address: ' + JSON.stringify(c.map((x) => [x.matched_pieces, x.encoding, x.url])));
  // what is not a finding
  const none = (text, why, url) => assert.deepEqual(send(text, 'in the body', url || 'https://quiet.other.test/x'), [], why);
  none(JSON.stringify({ h: heads.slice(0, 5) }), 'five runs: fewer than six');
  none(JSON.stringify({ h: heads.slice(0, 12).map((h) => h.slice(0, 20)) }), 'runs cut to twenty characters');
  none(JSON.stringify({ h: heads.slice(0, 12).map((h) => 'Another ' + h.slice(9)) }), 'text that is not the page\'s');
  none(JSON.stringify({ h: heads.slice(0, 12).map((h) => 'x9' + h) }), 'the page\'s text only in the middle of longer words');
  none(JSON.stringify({ t: 'The Daily Example | Latest news and features from here and there', d: 'Latest news, comment and features from The Daily Example of the day', s: 'Script text that no visitor sees, long enough to be a run of text', a: ['By A. Writer on a day', 'Short line', 'Home', 'News'] }), 'the title, the description and script text are not runs of the page\'s visible text, and short runs do not count');
  // one long run of the page's text is still the finding it was (not in pieces)
  const whole = send(visibleTextOf(html).slice(100, 700)); assert.ok(whole.length === 1 && whole[0].in_pieces === undefined && whole[0].matched_windows >= 4, 'a long run is reported by its windows');
  // the model: the group says the text came in pieces; another site, 8 runs: info; 30 runs: notable
  const ev = (f, i) => Object.assign({ event_id: 'F' + i, event_sequence: 10 + i, type: 'page-text-sent', timestamp_utc: new Date(Date.UTC(2026, 11, 8, 15, 0, i)).toISOString(), _ms: Date.UTC(2026, 11, 8, 15, 0, i) }, f);
  const run = (fs) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(Date.UTC(2026, 11, 8, 15, 0, 0)).toISOString(), _ms: Date.UTC(2026, 11, 8, 15, 0, 0) }].concat(fs.map(ev)); const mm = M.buildCaseModel({ manifest: { case_id: 'PP' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { g: M.deriveCaptureChannels(mm, es).page_text_sent, o: M.deriveObservations(mm, es, M.extractIndicators(mm, es)).filter((x) => x.id === 'page-text-sent') }; };
  const small = run(a); assert.equal(small.g.length, 1); assert.equal(small.g[0].max_pieces, 8); assert.equal(small.g[0].in_pieces, 1); assert.equal(small.o.length, 1); assert.equal(small.o[0].weight, 'info'); assert.match(small.o[0].title, /^Text shown on news\.example was sent to api\.collect\.other\.test, a different site, in separate runs$/); assert.match(small.o[0].detail, /up to 8 separate runs of the page’s visible text, about \d+ characters in all/);
  const many = send(JSON.stringify({ texts: heads.slice(0, 30) }), 'in the body', 'https://snap.other.test/t'); assert.equal(many[0].matched_pieces, 30); const big = run(many); assert.equal(big.o[0].weight, 'notable', 'thirty runs to another site'); 
  const mixed = run(whole.concat(a.map((x) => Object.assign({}, x, { host: whole[0].host })))); assert.ok(mixed.o.length === 1 && mixed.o[0].weight === 'notable' && !/in separate runs$/.test(mixed.o[0].title), 'a host that also got a long run is reported as before: ' + JSON.stringify(mixed.o.map((x) => [x.weight, x.title]))); }
// a payload that held separate runs of an earlier snapshot is still compared with a later snapshot for a long run (seen on huffpost.com: the
// long-run finding was no longer made once the runs had been reported), and its runs are not reported a second time
{ const runs = []; for (let i = 0; i < 12; i++) runs.push('Story number ' + i + ' about a made-up matter of some length here');
  const first = '<!doctype html><html><body>' + runs.map((r) => '<h2>' + r + '</h2>').join('') + '</body></html>'; const LONG = 'A long paragraph that the page shows only later, after the first snapshot was taken, and that runs on for well over two hundred characters so that four windows of it are in the payload that carried it away to another site. ';
  const pw = new PageTextWatch(); pw.noteSnapshot({ tabId: 'L', html: first, reason: 'load', artifactId: 'L1', pageUrl: 'https://news.example/' });
  const now = pw.outgoing({ tabId: 'L', where: 'in the body', text: JSON.stringify({ h: runs.slice(0, 8), body: LONG }), url: 'https://collect.other.test/x', refEventId: 'E-L' }); assert.ok(now.length === 1 && now[0].in_pieces === true, 'the runs are found at once');
  const later = pw.noteSnapshot({ tabId: 'L', html: first.replace('</body>', '<p>' + LONG + '</p></body>'), reason: 'after-click', artifactId: 'L2', pageUrl: 'https://news.example/' });
  assert.ok(later.length === 1 && later[0].in_pieces === undefined && later[0].matched_windows >= 4 && later[0].snapshot_after_request === true && later[0].ref_event_id === 'E-L', 'the long run is found when the later snapshot arrives, once: ' + JSON.stringify(later.map((x) => [x.in_pieces, x.matched_windows, x.snapshot_after_request]))); }
console.log(JSON.stringify({ ok: true, test: 'page text sent as separate runs' }));
